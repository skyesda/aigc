<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import Icon from './components/Icon.vue'
import CheckView from './views/CheckView.vue'
import WriteView from './views/WriteView.vue'
import LedgerView from './views/LedgerView.vue'
import GuideView from './views/GuideView.vue'
import { aiStatus, refreshAiStatus } from './lib/aiState'
import {
  aiConfig,
  aiConfigOpen,
  DEFAULT_BASE_URL,
  MODEL_PRESETS,
  normalizeEndpoint,
  saveAiConfig,
  clearAiConfig,
  hasLocalAiConfig,
} from './lib/aiConfig'
import { testConnection } from './lib/llm'
import { theme, toggleTheme } from './lib/theme'
import { initLedger, addWork } from './lib/store'
import { pushToast, toasts, dismissToast } from './lib/ui'
import type { TabKey, WritePayload } from './lib/nav'
import type { WorkRecord } from './lib/copyright'

const TABS: { key: TabKey; label: string; icon: string; desc: string }[] = [
  { key: 'check', label: '标识检测', icon: 'scan', desc: '检查图片显式与隐式 AI 标识' },
  { key: 'write', label: '标识写入', icon: 'pen', desc: '写入隐式元数据并读回校验' },
  { key: 'ledger', label: '版权登记', icon: 'ledger', desc: '登记素材来源并导出台账' },
  { key: 'guide', label: '使用说明', icon: 'guide', desc: '规范依据、检测原理与离线说明' },
]

const activeTab = ref<TabKey>('check')
const writePayload = ref<WritePayload | null>(null)

function setTab(key: TabKey) {
  activeTab.value = key
  try {
    history.replaceState(null, '', '#' + key)
  } catch {
    /* 忽略 */
  }
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

function onWrite(payload: WritePayload) {
  writePayload.value = payload
  setTab('write')
}

function onRegister(prefill: Partial<WorkRecord>) {
  const w = addWork(prefill)
  setTab('ledger')
  pushToast(`已登记「${w.title || w.id}」到版权台账，可继续补充来源与授权信息`, 'ok')
}

const aiChip = computed(() => {
  if (!aiStatus.value) return { cls: 'off', text: '模型未配置', title: '点击右上角「模型配置」填写接口地址、API Key 与模型名称；不配置时检测、写入与登记仍可正常使用' }
  if (aiStatus.value.configured) {
    return { cls: 'ok', text: `模型已配置 · ${aiStatus.value.model}`, title: '已配置模型，标识检测页可选用单图 AI 视觉复核（非必需）' }
  }
  return { cls: 'off', text: '模型未配置 · 本地检测可用', title: '未配置 API Key，标识检测（元数据 + 本地 OCR）与标识写入仍可正常使用' }
})

const toastIcon = (kind: string) => (kind === 'ok' ? 'checkCircle' : kind === 'info' ? 'info' : 'alert')

/* ---------- 模型配置弹窗 ---------- */
const cfgForm = reactive({ baseUrl: '', apiKey: '', model: '' })
const showKey = ref(false)
const testing = ref(false)
const testResult = ref<{ ok: boolean; msg: string } | null>(null)

function openAiConfig() {
  cfgForm.baseUrl = aiConfig.baseUrl
  cfgForm.apiKey = aiConfig.apiKey
  cfgForm.model = aiConfig.model
  showKey.value = false
  testResult.value = null
  aiConfigOpen.value = true
}

function closeAiConfig() {
  aiConfigOpen.value = false
}

function formConfig() {
  return {
    baseUrl: normalizeEndpoint(cfgForm.baseUrl) || DEFAULT_BASE_URL,
    apiKey: cfgForm.apiKey.trim(),
    model: cfgForm.model.trim(),
  }
}

async function onSaveAiConfig() {
  const cfg = formConfig()
  if (cfg.apiKey && !cfg.model) {
    pushToast('请填写模型名称', 'warn')
    return
  }
  saveAiConfig(cfg)
  await refreshAiStatus()
  pushToast(cfg.apiKey ? '模型配置已保存并生效' : '已清除 API Key，回到默认状态', cfg.apiKey ? 'ok' : 'info')
  closeAiConfig()
}

async function onTestAiConfig() {
  const cfg = formConfig()
  if (!cfg.apiKey) {
    testResult.value = { ok: false, msg: '请先填写 API Key' }
    return
  }
  if (!cfg.model) {
    testResult.value = { ok: false, msg: '请先填写模型名称' }
    return
  }
  testing.value = true
  testResult.value = null
  try {
    const r = await testConnection(cfg)
    testResult.value = { ok: true, msg: `连接成功 · 模型 ${r.model} · ${r.latencyMs}ms` }
  } catch (e) {
    testResult.value = { ok: false, msg: (e as Error).message || '连接失败' }
  } finally {
    testing.value = false
  }
}

function onClearAiConfig() {
  clearAiConfig()
  cfgForm.baseUrl = aiConfig.baseUrl
  cfgForm.apiKey = ''
  cfgForm.model = aiConfig.model
  testResult.value = null
  refreshAiStatus()
  pushToast('已恢复默认配置并清除本机 API Key', 'info')
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && aiConfigOpen.value) closeAiConfig()
}

watch(aiConfigOpen, (open) => {
  document.documentElement.classList.toggle('modal-open', open)
})

onMounted(() => {
  initLedger()
  refreshAiStatus()
  window.addEventListener('keydown', onKeydown)
  try {
    const h = location.hash.replace('#', '') as TabKey
    if (TABS.some((t) => t.key === h)) activeTab.value = h
  } catch {
    /* 忽略 */
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <header class="topbar">
    <div class="brand" role="button" tabindex="0" @click="setTab('check')" @keydown.enter="setTab('check')">
      <span class="brand-seal" aria-hidden="true">墨</span>
      <span class="brand-text">
        <span class="brand-name">墨印</span>
        <span class="brand-sub">AIGC 作品标识与版权自查</span>
      </span>
    </div>
    <nav class="nav-desktop" aria-label="主导航">
      <button
        v-for="t in TABS"
        :key="t.key"
        class="nav-item"
        :class="{ active: activeTab === t.key }"
        :title="t.desc"
        @click="setTab(t.key)"
      >
        <Icon :name="t.icon" :size="17" />
        <span>{{ t.label }}</span>
      </button>
    </nav>
    <div class="topbar-right">
      <button class="ai-chip" :class="aiChip.cls" :title="aiChip.title" type="button" @click="openAiConfig">
        <span class="dot"></span>
        <span class="txt">{{ aiChip.text }}</span>
      </button>
      <button
        class="top-icon"
        :class="{ on: hasLocalAiConfig }"
        type="button"
        aria-label="模型配置"
        title="模型配置（接口地址、API Key、模型名称）"
        @click="openAiConfig"
      >
        <Icon name="sliders" :size="18" />
        <span v-if="hasLocalAiConfig" class="top-icon-dot" aria-hidden="true"></span>
      </button>
      <button
        class="top-icon"
        type="button"
        :aria-label="theme === 'dark' ? '切换到浅色模式' : '切换到深色模式'"
        :title="theme === 'dark' ? '切换到浅色模式' : '切换到深色模式'"
        @click="toggleTheme"
      >
        <Icon :name="theme === 'dark' ? 'sun' : 'moon'" :size="18" />
      </button>
    </div>
  </header>

  <main>
    <CheckView v-show="activeTab === 'check'" @write="onWrite" @register="onRegister" @navigate="setTab" />
    <WriteView v-show="activeTab === 'write'" :incoming="writePayload" @consumed="writePayload = null" @navigate="setTab" />
    <LedgerView v-show="activeTab === 'ledger'" @navigate="setTab" />
    <GuideView v-show="activeTab === 'guide'" @navigate="setTab" />
  </main>

  <nav class="bottom-nav" aria-label="底部导航">
    <button
      v-for="t in TABS"
      :key="t.key"
      class="bottom-item"
      :class="{ active: activeTab === t.key }"
      @click="setTab(t.key)"
    >
      <Icon :name="t.icon" :size="22" />
      <span>{{ t.label }}</span>
    </button>
  </nav>

  <Teleport to="body">
    <div v-if="aiConfigOpen" class="cfg-backdrop" @click.self="closeAiConfig">
      <section class="cfg-modal" role="dialog" aria-modal="true" aria-labelledby="cfg-title">
        <header class="cfg-hd">
          <div>
            <h2 id="cfg-title" class="cfg-title">模型配置</h2>
            <p class="cfg-sub">用于标识检测页的「AI 视觉复核」，不配置也能完成全部本地检测、写入与登记</p>
          </div>
          <button class="icon-btn" type="button" aria-label="关闭" @click="closeAiConfig">
            <Icon name="x" :size="18" />
          </button>
        </header>

        <div class="cfg-bd">
          <div class="field">
            <label class="label" for="cfg-url">接口地址 <span class="opt">OpenAI 兼容 /chat/completions</span></label>
            <input
              id="cfg-url"
              v-model="cfgForm.baseUrl"
              class="input mono"
              type="url"
              spellcheck="false"
              autocomplete="off"
              placeholder="https://api.openai.com/v1/chat/completions"
            />
            <div class="hint">可只填写到 <code>/v1</code>，保存时会自动补全 <code>/chat/completions</code>。支持 OpenAI 兼容协议的服务均可填写。</div>
          </div>

          <div class="field">
            <label class="label" for="cfg-model">模型名称 <span class="opt">需支持图片输入</span></label>
            <input
              id="cfg-model"
              v-model="cfgForm.model"
              class="input mono"
              list="cfg-model-list"
              spellcheck="false"
              autocomplete="off"
              placeholder="如 deepseek-flash"
            />
            <datalist id="cfg-model-list">
              <option v-for="m in MODEL_PRESETS" :key="m" :value="m" />
            </datalist>
            <div class="hint">可从下拉预设选择，也可直接输入任意模型名称。</div>
          </div>

          <div class="field">
            <label class="label" for="cfg-key">API Key <span class="opt">仅保存在本机浏览器</span></label>
            <div class="cfg-key-row">
              <input
                id="cfg-key"
                v-model="cfgForm.apiKey"
                class="input mono"
                :type="showKey ? 'text' : 'password'"
                spellcheck="false"
                autocomplete="off"
                placeholder="sk-..."
              />
              <button class="btn btn-soft btn-sm" type="button" @click="showKey = !showKey">
                <Icon :name="showKey ? 'lock' : 'eye'" :size="14" />
                <span>{{ showKey ? '隐藏' : '显示' }}</span>
              </button>
            </div>
            <div class="hint">仅存储在当前浏览器的 localStorage，保存后立即生效；请求经本地服务转发，不会写入构建产物。</div>
          </div>

          <div v-if="testResult" class="cfg-test" :class="testResult.ok ? 'ok' : 'bad'">
            <Icon :name="testResult.ok ? 'checkCircle' : 'alert'" :size="15" />
            <span>{{ testResult.msg }}</span>
          </div>

          <div class="note-box mt-12">
            <Icon name="shield" :size="15" />
            <span v-if="hasLocalAiConfig">已保存本机配置（{{ aiConfig.model }}）；未主动点击「AI 复核」时不会发起任何外部请求，检测与写入均在本机离线完成。</span>
            <span v-else-if="aiStatus && aiStatus.configured">当前未填写本机配置，但检测到本地环境变量或密钥文件兜底（{{ aiStatus.model }}），仍可使用 AI 复核。「清除配置」只清除浏览器中保存的配置。</span>
            <span v-else>未填写 API Key 时不会发起任何外部请求，全部检测与写入均在本机离线完成。</span>
          </div>
        </div>

        <footer class="cfg-ft">
          <button class="btn btn-ghost btn-sm cfg-clear" type="button" @click="onClearAiConfig">
            <Icon name="trash" :size="14" />
            <span>清除配置</span>
          </button>
          <div class="cfg-ft-right">
            <button class="btn btn-soft" type="button" :disabled="testing" @click="onTestAiConfig">
              <span v-if="testing" class="spinner"></span>
              <Icon v-else name="ai" :size="15" />
              <span>{{ testing ? '测试中…' : '测试连接' }}</span>
            </button>
            <button class="btn btn-primary" type="button" @click="onSaveAiConfig">
              <Icon name="check" :size="15" />
              <span>保存并生效</span>
            </button>
          </div>
        </footer>
      </section>
    </div>
  </Teleport>

  <div class="toast-host" aria-live="polite">
    <div v-for="t in toasts" :key="t.id" class="toast" :class="t.kind" @click="dismissToast(t.id)">
      <Icon :name="toastIcon(t.kind)" :size="16" />
      <span>{{ t.text }}</span>
    </div>
  </div>
</template>

<style scoped>
.topbar-right {
  flex: none;
  display: flex;
  align-items: center;
  gap: 6px;
}
.topbar-right .ai-chip {
  border: 1px solid var(--line);
  cursor: pointer;
  font-family: inherit;
  transition: border-color 0.15s, background 0.15s;
}
.topbar-right .ai-chip:hover { border-color: var(--red); }
.top-icon {
  position: relative;
  display: inline-grid;
  place-items: center;
  width: 34px; height: 34px;
  border-radius: 9px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--ink-2);
  transition: background 0.15s, color 0.15s, border-color 0.15s;
}
.top-icon:hover { background: var(--hover-soft); color: var(--ink); }
.top-icon.on { color: var(--red); }
.top-icon-dot {
  position: absolute;
  top: 6px; right: 6px;
  width: 7px; height: 7px;
  border-radius: 50%;
  background: var(--green);
  box-shadow: 0 0 0 2px var(--paper-2);
}


/* ---------- 模型配置弹窗 ---------- */
.cfg-backdrop {
  position: fixed; inset: 0; z-index: 70;
  background: rgba(10, 14, 12, 0.5);
  backdrop-filter: blur(3px);
  -webkit-backdrop-filter: blur(3px);
  display: flex; align-items: center; justify-content: center;
  padding: 24px;
  animation: fadeIn 0.16s ease;
}
.cfg-modal {
  width: 100%; max-width: 520px; max-height: calc(100vh - 48px);
  overflow-y: auto;
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: 18px;
  box-shadow: var(--shadow-lg);
  animation: slideUp 0.2s ease;
}
.cfg-hd {
  display: flex; align-items: flex-start; justify-content: space-between; gap: 12px;
  padding: 18px 22px 14px;
  border-bottom: 1px solid var(--line-2);
}
.cfg-title { font-family: var(--serif); font-size: 19px; font-weight: 700; }
.cfg-sub { font-size: 12.5px; color: var(--muted); margin-top: 4px; line-height: 1.55; }
.cfg-bd { padding: 18px 22px 16px; display: flex; flex-direction: column; gap: 14px; }
.cfg-key-row { display: flex; gap: 8px; }
.cfg-key-row .input { flex: 1; min-width: 0; }
.cfg-test {
  display: flex; align-items: flex-start; gap: 8px;
  padding: 9px 11px; border-radius: 9px; font-size: 12.5px; line-height: 1.5;
  border: 1px solid var(--line-2);
}
.cfg-test .ico { margin-top: 1px; }
.cfg-test.ok { background: var(--green-soft); border-color: transparent; color: var(--green); }
.cfg-test.bad { background: var(--red-soft); border-color: transparent; color: var(--red-ink); }
.cfg-ft {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 14px 22px;
  border-top: 1px solid var(--line-2);
  background: var(--card-2);
  border-radius: 0 0 18px 18px;
}
.cfg-ft-right { display: flex; align-items: center; gap: 8px; }
.cfg-clear { color: var(--muted); }
.cfg-bd code {
  font-family: var(--mono); font-size: 0.92em;
  background: var(--code-bg); padding: 1px 5px; border-radius: 4px;
}
@media (max-width: 920px) {
  .topbar-right { gap: 2px; margin-left: auto; }
  .top-icon { width: 32px; height: 32px; }
  .topbar-right .ai-chip { margin-left: 0; max-width: 150px; }
  .cfg-backdrop { padding: 0; align-items: flex-end; }
  .cfg-modal { max-width: none; border-radius: 20px 20px 0 0; max-height: calc(100vh - 28px); }
  .cfg-ft { border-radius: 0; padding-bottom: calc(14px + var(--safe-b)); }
  .cfg-ft .btn { flex: 1; }
  .cfg-clear { flex: 0 0 auto; }
}
</style>