// 跨视图跳转的载荷类型
export interface WritePayload {
  name: string
  mime: string
  bytes: Uint8Array
  dataUrl: string
}

export type TabKey = 'check' | 'write' | 'ledger' | 'guide'
