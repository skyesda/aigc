// 本机模型配置：接口地址、模型名称、API Key 仅保存在浏览器 localStorage，经本地代理转发
import { computed, reactive, ref } from 'vue'

export const DEFAULT_BASE_URL = 'https://api.deepseek.com/v1/chat/completions'
export const DEFAULT_MODEL = 'deepseek-flash'
export const MODEL_PRESETS = [
  'deepseek-flash',
  'deepseek-chat',
  'deepseek-v4-pro',
  'gpt-4o-mini',
  'gpt-4o',
  'qwen-vl-max',
  'glm-4v-plus',
]

export interface LocalAiConfig {
  baseUrl: string
  apiKey: string
  model: string
}

const CONFIG_KEY = 'saig25.aiconfig.v1'

export const aiConfig = reactive<LocalAiConfig>({
  baseUrl: DEFAULT_BASE_URL,
  apiKey: '',
  model: DEFAULT_MODEL,
})

/** 右上角模型配置弹窗开关 */
export const aiConfigOpen = ref(false)

/** 用户可只填到 /v1，统一补全为 /chat/completions */
export function normalizeEndpoint(input: string): string {
  let u = (input || '').trim()
  if (!u) return ''
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u
  u = u.replace(/\/+$/, '')
  if (!/\/chat\/completions$/i.test(u)) u += '/chat/completions'
  return u
}

function persist() {
  try {
    if (aiConfig.apiKey) {
      localStorage.setItem(
        CONFIG_KEY,
        JSON.stringify({ baseUrl: aiConfig.baseUrl, apiKey: aiConfig.apiKey, model: aiConfig.model }),
      )
    } else {
      localStorage.removeItem(CONFIG_KEY)
    }
  } catch {
    /* 忽略存储受限 */
  }
}

export function loadAiConfig() {
  try {
    const raw = localStorage.getItem(CONFIG_KEY)
    if (!raw) return
    const o = JSON.parse(raw) as Partial<LocalAiConfig>
    aiConfig.baseUrl = normalizeEndpoint(String(o.baseUrl || '')) || DEFAULT_BASE_URL
    aiConfig.apiKey = String(o.apiKey || '').trim()
    aiConfig.model = String(o.model || '').trim() || DEFAULT_MODEL
  } catch {
    /* 配置损坏时回到默认值 */
  }
}

export function saveAiConfig(cfg: LocalAiConfig) {
  aiConfig.baseUrl = normalizeEndpoint(cfg.baseUrl) || DEFAULT_BASE_URL
  aiConfig.apiKey = (cfg.apiKey || '').trim()
  aiConfig.model = (cfg.model || '').trim() || DEFAULT_MODEL
  persist()
}

export function clearAiConfig() {
  aiConfig.baseUrl = DEFAULT_BASE_URL
  aiConfig.apiKey = ''
  aiConfig.model = DEFAULT_MODEL
  persist()
}

export const hasLocalAiConfig = computed(() => !!(aiConfig.apiKey && aiConfig.model && aiConfig.baseUrl))

export function localAiPayload(): LocalAiConfig | null {
  if (!hasLocalAiConfig.value) return null
  return { baseUrl: aiConfig.baseUrl, apiKey: aiConfig.apiKey, model: aiConfig.model }
}