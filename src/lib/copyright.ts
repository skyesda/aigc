// 版权自查：作品登记类型、规则引擎、风险分级、CSV 导出与示例数据
export type SourceType = 'self' | 'ai' | 'cc0' | 'cc-by' | 'cc-by-sa' | 'cc-by-nc' | 'cc-by-nd' | 'stock' | 'licensed' | 'unknown'
export type PortraitAuth = 'not-needed' | 'yes' | 'no' | 'unknown'
export type ThirdPartyState = 'none' | 'yes' | 'unknown'
export type RiskLevel = '低' | '中' | '高'

export interface WorkRecord {
  id: string
  title: string
  workType: string
  author: string
  createdAt: string
  tool: string
  sourceType: SourceType
  sourceNote: string
  license: string
  portraitAuth: PortraitAuth
  thirdParty: ThirdPartyState
  thirdPartyNote: string
  explicitLabel: boolean
  implicitLabel: boolean
  licenseId: string
  notes: string
}

export const SOURCE_OPTIONS: { value: SourceType; label: string; short: string }[] = [
  { value: 'self', label: '自有原创 / 自行拍摄', short: '自有原创' },
  { value: 'ai', label: 'AI 生成（本工具 / AI 模型生成）', short: 'AI生成' },
  { value: 'cc0', label: 'CC0 / 公有领域', short: 'CC0/公有领域' },
  { value: 'cc-by', label: 'CC BY（署名）', short: 'CC BY' },
  { value: 'cc-by-sa', label: 'CC BY-SA（署名-相同方式共享）', short: 'CC BY-SA' },
  { value: 'cc-by-nc', label: 'CC BY-NC（署名-非商业性使用）', short: 'CC BY-NC' },
  { value: 'cc-by-nd', label: 'CC BY-ND（署名-禁止演绎）', short: 'CC BY-ND' },
  { value: 'stock', label: '正版图库 / 素材平台授权', short: '图库授权' },
  { value: 'licensed', label: '已获得权利人书面授权', short: '书面授权' },
  { value: 'unknown', label: '来源不明 / 待补充', short: '来源不明' },
]

export const WORK_TYPES = ['插画 / 海报', '摄影图片', '设计稿 / 文创图案', '商品展示图', '图文 / 文案', '短视频', '其他']

export const PORTRAIT_OPTIONS: { value: PortraitAuth; label: string }[] = [
  { value: 'not-needed', label: '不涉及可识别自然人' },
  { value: 'yes', label: '已取得肖像授权' },
  { value: 'no', label: '未取得授权' },
  { value: 'unknown', label: '不确定 / 待核实' },
]

export const THIRD_PARTY_OPTIONS: { value: ThirdPartyState; label: string }[] = [
  { value: 'none', label: '不包含' },
  { value: 'yes', label: '包含他人作品 / 商标 / 建筑作品' },
  { value: 'unknown', label: '不确定 / 待核实' },
]

export function sourceLabel(v: SourceType): string {
  return SOURCE_OPTIONS.find((o) => o.value === v)?.short || v
}

export function portraitLabel(v: PortraitAuth): string {
  return PORTRAIT_OPTIONS.find((o) => o.value === v)?.label || v
}

export function thirdPartyLabel(v: ThirdPartyState): string {
  return THIRD_PARTY_OPTIONS.find((o) => o.value === v)?.label || v
}

export function emptyWork(id: string): WorkRecord {
  const today = new Date()
  const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
  return {
    id,
    title: '',
    workType: WORK_TYPES[0],
    author: '',
    createdAt: date,
    tool: '',
    sourceType: 'self',
    sourceNote: '',
    license: '',
    portraitAuth: 'not-needed',
    thirdParty: 'none',
    thirdPartyNote: '',
    explicitLabel: false,
    implicitLabel: false,
    licenseId: '',
    notes: '',
  }
}

export function isAiWork(w: Pick<WorkRecord, 'sourceType'>): boolean {
  return w.sourceType === 'ai'
}

export function isCcSource(t: SourceType): boolean {
  return t === 'cc0' || t === 'cc-by' || t === 'cc-by-sa' || t === 'cc-by-nc' || t === 'cc-by-nd'
}

export interface Finding {
  level: 'ok' | 'info' | 'warn' | 'high'
  text: string
}

export interface Assessment {
  risk: RiskLevel
  findings: Finding[]
  suggestions: string[]
  isAi: boolean
}

/** 本地规则引擎：逐项评估单件作品的标识、素材来源、授权与许可义务 */
export function assessWork(w: WorkRecord): Assessment {
  const findings: Finding[] = []
  const suggestions: string[] = []
  const ai = isAiWork(w)
  let hasHigh = false
  let hasMedium = false

  // 1. AI 生成作品的显式 / 隐式标识
  if (ai) {
    if (w.explicitLabel && w.implicitLabel) {
      findings.push({ level: 'ok', text: 'AI 生成作品，显式标识与隐式标识均已具备' })
    } else if (!w.explicitLabel && !w.implicitLabel) {
      hasHigh = true
      findings.push({ level: 'high', text: 'AI 生成作品未添加显式标识，也未写入隐式元数据标识' })
      suggestions.push('在画面边角添加“人工智能生成合成”等显式标识（文字高度不低于最短边 5%），并写入隐式标识')
    } else if (!w.explicitLabel) {
      hasMedium = true
      findings.push({ level: 'warn', text: '缺少显式标识：需要保存、发布或传播时应在画面适当位置添加显式标识' })
      suggestions.push('保存、发布前在画面边角添加“人工智能生成合成”等显式标识，文字高度不低于最短边 5%，并用「标识检测」复核')
    }
    if (!w.implicitLabel) {
      if (w.explicitLabel) {
        hasMedium = true
        findings.push({ level: 'warn', text: '缺少隐式标识：文件元数据中未写入 AIGC 隐式标识' })
      }
      suggestions.push('在本工具「标识写入」中为原文件写入 TC260 XMP 隐式标识并保留校验值')
    }
    if (w.explicitLabel && w.implicitLabel) {
      findings.push({ level: 'info', text: '发布或传播时建议保留原文件元数据，不裁剪、不二次压缩破坏隐式标识' })
    }
    // AI 生成作品的制作工具/模型注明
    if (!w.tool.trim()) {
      hasMedium = true
      findings.push({ level: 'warn', text: '未填写生成所用的 AI 工具或模型名称' })
      suggestions.push('补充生成所用的 AI 工具、模型名称及版本，便于溯源与登记')
    }
  }

  // 2. 素材来源
  switch (w.sourceType) {
    case 'self':
      findings.push({ level: 'ok', text: '素材为自有原创或自行拍摄' })
      if (!w.sourceNote.trim()) suggestions.push('简要注明拍摄/创作时间、地点或原始文件留存位置')
      break
    case 'ai':
      break
    case 'cc0':
      findings.push({ level: 'ok', text: 'CC0 / 公有领域素材，可自由使用' })
      if (!w.sourceNote.trim()) suggestions.push('记录素材来源链接或数据集名称，便于日后核查')
      break
    case 'cc-by':
    case 'cc-by-sa':
    case 'cc-by-nc':
    case 'cc-by-nd': {
      findings.push({ level: 'ok', text: `采用 ${sourceLabel(w.sourceType)} 许可素材` })
      if (!w.license.trim() || !w.sourceNote.trim()) {
        hasMedium = true
        findings.push({ level: 'warn', text: 'CC 许可素材需记录来源链接、作者与许可版本' })
        suggestions.push('补充素材链接、原作者署名及许可协议版本号（如 CC BY 4.0）')
      }
      if (w.sourceType === 'cc-by' || w.sourceType === 'cc-by-sa' || w.sourceType === 'cc-by-nc' || w.sourceType === 'cc-by-nd') {
        findings.push({ level: 'info', text: '署名义务：需以合理方式注明原作者与许可协议' })
        suggestions.push('在作品说明或发布页面标注原作者署名、“CC BY 4.0”等许可名称及链接')
      }
      if (w.sourceType === 'cc-by-sa') {
        findings.push({ level: 'info', text: '相同方式共享：改编后的作品需以相同许可协议发布' })
        suggestions.push('若对该素材进行了改编，衍生作品建议同样采用 CC BY-SA 协议发布')
      }
      if (w.sourceType === 'cc-by-nc') {
        hasMedium = true
        findings.push({ level: 'warn', text: '非商业限制：不得将素材用于商业目的或商业宣传' })
        suggestions.push('若用于门店宣传、商品售卖等商业场景，请更换为可商用素材或取得书面授权')
      }
      if (w.sourceType === 'cc-by-nd') {
        hasMedium = true
        findings.push({ level: 'warn', text: '禁止演绎：不得对素材进行改编、混剪或二次创作' })
        suggestions.push('如需二次创作，请更换允许演绎的素材或取得原作者书面许可')
      }
      break
    }
    case 'stock':
    case 'licensed':
      findings.push({ level: 'ok', text: w.sourceType === 'stock' ? '使用正版图库 / 素材平台授权素材' : '已获得权利人书面授权' })
      if (!w.license.trim()) {
        hasMedium = true
        findings.push({ level: 'warn', text: '缺少授权凭证信息（授权书编号、订单号或平台许可记录）' })
        suggestions.push('补充授权凭证编号、授权范围（是否含商用/AI 训练）与有效期，并留存原件')
      }
      break
    case 'unknown':
      hasHigh = true
      findings.push({ level: 'high', text: '素材来源不明，存在侵权风险，不建议直接发布或商用' })
      suggestions.push('暂停使用该素材，追溯原始来源；无法确认授权时建议更换为自有、CC0 或已授权素材')
      break
  }
  if (!isCcSource(w.sourceType) && w.sourceType !== 'unknown' && w.sourceType !== 'self' && !w.sourceNote.trim()) {
    suggestions.push('在素材来源说明中记录来源平台、链接或授权文件位置')
  }

  // 3. 肖像权
  if (w.portraitAuth === 'no') {
    hasHigh = true
    findings.push({ level: 'high', text: '作品包含可识别自然人且未取得肖像授权' })
    suggestions.push('停止发布含该人物的画面，取得本人书面同意或对人物进行虚化/替换；涉及未成年人须监护人同意')
  } else if (w.portraitAuth === 'unknown') {
    hasMedium = true
    findings.push({ level: 'warn', text: '无法确认肖像授权情况' })
    suggestions.push('核实画面中是否有可识别自然人，如有则需取得肖像使用同意')
  } else if (w.portraitAuth === 'yes') {
    findings.push({ level: 'ok', text: '已取得肖像授权（建议留存授权记录）' })
  }

  // 4. 第三方作品 / 商标 / 建筑作品
  if (w.thirdParty === 'yes') {
    hasMedium = true
    findings.push({ level: 'warn', text: '包含第三方作品、商标或建筑作品，需评估合理使用边界' })
    suggestions.push('取得相关权利人许可，或避免突出使用他人商标、避免对他人作品进行实质性替代的使用')
  } else if (w.thirdParty === 'unknown') {
    hasMedium = true
    findings.push({ level: 'warn', text: '未确认是否包含第三方作品或商标元素' })
    suggestions.push('逐项核对画面元素，确认无未经许可的他人作品、商标、卡通形象')
  }

  // 5. 登记完整性
  if (!w.title.trim()) {
    hasMedium = true
    findings.push({ level: 'warn', text: '登记信息不完整：未填写作品名称' })
    suggestions.push('补全作品名称、作者/权利人与登记日期')
  }
  if (!w.author.trim()) suggestions.push('填写作者或权利人名称，便于版权登记与追溯')

  const risk: RiskLevel = hasHigh ? '高' : hasMedium ? '中' : '低'
  return { risk, findings, suggestions, isAi: ai }
}

/* ------------------------------ 导出 ------------------------------ */

function csvCell(v: unknown): string {
  const s = v == null ? '' : String(v)
  if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"'
  return s
}

const CRLF = '\r\n'

export function buildLedgerCsv(works: WorkRecord[]): string {
  const header = [
    '作品编号',
    '作品名称',
    '作品类型',
    '作者/权利人',
    '创作/登记日期',
    '制作工具/模型',
    '素材来源类型',
    '素材来源说明',
    '授权/许可协议',
    '肖像授权',
    '含第三方作品/商标',
    '第三方内容说明',
    '显式标识',
    '隐式标识',
    '隐式标识编号',
    '本地风险等级',
    '风险与核查说明',
    '整改建议',
    '备注',
  ]
  const rows = works.map((w) => {
    const a = assessWork(w)
    return [
      w.id,
      w.title,
      w.workType,
      w.author,
      w.createdAt,
      w.tool,
      sourceLabel(w.sourceType),
      w.sourceNote,
      w.license,
      portraitLabel(w.portraitAuth),
      thirdPartyLabel(w.thirdParty),
      w.thirdPartyNote,
      w.explicitLabel ? '已添加' : '未添加',
      w.implicitLabel ? '已写入' : '未写入',
      w.licenseId,
      a.risk,
      a.findings.filter((f) => f.level !== 'ok').map((f) => f.text).join('；'),
      a.suggestions.join('；'),
      w.notes,
    ]
  })
  return '\uFEFF' + [header, ...rows].map((r) => r.map(csvCell).join(',')).join(CRLF) + CRLF
}

/** 生成 4 条示例登记数据，便于快速体验登记与导出 */
export function buildSampleWorks(): WorkRecord[] {
  const today = new Date()
  const d = (offset: number) => {
    const t = new Date(today.getTime() - offset * 86400000)
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`
  }
  return [
    {
      ...emptyWork('W-001'),
      title: '黎黄陂路老街插画 · 主视觉',
      workType: '插画 / 海报',
      author: '示例作者',
      createdAt: d(6),
      tool: '图像生成模型（外部 AI 工具）',
      sourceType: 'ai',
      sourceNote: '提示词原创，画面由模型生成，无第三方素材',
      license: '自有项目成果',
      portraitAuth: 'not-needed',
      thirdParty: 'none',
      thirdPartyNote: '',
      explicitLabel: true,
      implicitLabel: true,
      licenseId: 'AIGC-2026-0001',
      notes: '已通过本工具写入隐式标识，显式标识位于右下角',
    },
    {
      ...emptyWork('W-002'),
      title: '巴公房子夜景海报（AI 辅助）',
      workType: '插画 / 海报',
      author: '示例作者',
      createdAt: d(4),
      tool: '图像生成模型（外部 AI 工具）',
      sourceType: 'ai',
      sourceNote: '画面由 AI 生成，未使用第三方素材',
      license: '',
      portraitAuth: 'not-needed',
      thirdParty: 'unknown',
      thirdPartyNote: '画面疑似含相近历史建筑外观，待核实',
      explicitLabel: true,
      implicitLabel: false,
      licenseId: '',
      notes: '仅做了显式标识，原始文件尚未写入隐式标识',
    },
    {
      ...emptyWork('W-003'),
      title: '江岸文创纹样底纹',
      workType: '设计稿 / 文创图案',
      author: '示例作者',
      createdAt: d(2),
      tool: '手绘 + 数码绘制',
      sourceType: 'cc-by',
      sourceNote: '基于 Wikimedia Commons 公开矢量纹样改编（示例链接）',
      license: 'CC BY 4.0',
      portraitAuth: 'not-needed',
      thirdParty: 'none',
      thirdPartyNote: '',
      explicitLabel: false,
      implicitLabel: false,
      licenseId: '',
      notes: '发布时需署名原作者',
    },
    {
      ...emptyWork('W-004'),
      title: '门店宣传图 · 老店新颜',
      workType: '商品展示图',
      author: '示例作者',
      createdAt: d(1),
      tool: '图像生成模型 + 图库素材',
      sourceType: 'unknown',
      sourceNote: '从网络搜索下载，出处待查',
      license: '',
      portraitAuth: 'unknown',
      thirdParty: 'yes',
      thirdPartyNote: '画面中出现品牌招牌与人物侧影',
      explicitLabel: false,
      implicitLabel: false,
      licenseId: '',
      notes: '待追溯素材来源',
    },
  ]
}
