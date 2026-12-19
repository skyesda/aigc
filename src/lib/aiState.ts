// 全局 AI 状态（供各视图共享）：本机模型配置优先，本地环境变量兜底
import { ref } from 'vue'
import { getAiStatus, type AiStatus } from './llm'
import { aiConfig, hasLocalAiConfig } from './aiConfig'

export const aiStatus = ref<AiStatus | null>(null)
export const aiStatusError = ref('')

export async function refreshAiStatus(): Promise<void> {
  const local = hasLocalAiConfig.value
  try {
    const remote = await getAiStatus()
    if (local) {
      aiStatus.value = {
        configured: true,
        model: aiConfig.model,
        provider: '本机配置',
        baseUrl: aiConfig.baseUrl,
      }
    } else {
      aiStatus.value = remote
    }
    aiStatusError.value = ''
  } catch (e) {
    if (local) {
      // 本地代理不可达时仍以本机配置为准，实际请求时会给出错误提示
      aiStatus.value = { configured: true, model: aiConfig.model, provider: '本机配置', baseUrl: aiConfig.baseUrl }
      aiStatusError.value = ''
    } else {
      aiStatus.value = null
      aiStatusError.value = (e as Error).message || '状态获取失败'
    }
  }
}