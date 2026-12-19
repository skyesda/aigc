// 前端与大模型本地代理（/api/ai/*）的通信封装；用户本机模型配置随请求发送给本地代理转发
import { localAiPayload, type LocalAiConfig } from './aiConfig'

export interface AiStatus {
  configured: boolean
  model: string
  provider: string
  baseUrl?: string
}

export interface VisionLabelResult {
  hasExplicitLabel: boolean
  labelText: string
  position: string
  heightRatio: number
  clear: boolean
  reason: string
}

export interface VisionLabelResponse {
  result: VisionLabelResult
  model: string
  latencyMs: number
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let resp: Response
  try {
    resp = await fetch('api/ai' + path, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    })
  } catch {
    throw new Error('无法连接本地 AI 代理，请确认通过 npm run dev / preview 启动的本地服务访问')
  }
  const text = await resp.text()
  let data: Record<string, unknown> = {}
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {}
  } catch {
    throw new Error(`AI 代理返回了非 JSON 响应（HTTP ${resp.status}）`)
  }
  if (!resp.ok || data.ok === false) {
    const msg = typeof data.error === 'string' ? data.error : `AI 服务请求失败（HTTP ${resp.status}）`
    throw new Error(msg)
  }
  return data as T
}

export async function getAiStatus(cfg?: LocalAiConfig | null): Promise<AiStatus> {
  const config = cfg ?? localAiPayload()
  const data = await request<{ configured: boolean; model: string; provider: string; baseUrl?: string }>('/status', {
    method: 'POST',
    body: JSON.stringify(config ? { config } : {}),
  })
  return { configured: !!data.configured, model: data.model, provider: data.provider || '', baseUrl: data.baseUrl }
}

/** 发送一条极短消息验证接口地址、密钥与模型是否可用 */
export async function testConnection(cfg?: LocalAiConfig | null): Promise<{ model: string; latencyMs: number }> {
  const config = cfg ?? localAiPayload()
  const data = await request<{ model: string; latencyMs: number }>('/test', {
    method: 'POST',
    body: JSON.stringify(config ? { config } : {}),
  })
  return { model: data.model, latencyMs: data.latencyMs }
}

export async function visionLabel(dataUrl: string, filename: string): Promise<VisionLabelResponse> {
  const config = localAiPayload()
  const data = await request<{ result: VisionLabelResult; model: string; latencyMs: number }>('/vision-label', {
    method: 'POST',
    body: JSON.stringify({ image: dataUrl, filename, ...(config ? { config } : {}) }),
  })
  return { result: data.result, model: data.model, latencyMs: data.latencyMs }
}