// 隐式标识解析 / 写入 / 读回校验 单元测试（Node 运行：npm test）
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseImageMeta, scanJpegSegments } from '../src/lib/aigcContainers'
import { parseAigcJson, parseXmpPacket, createCollector } from '../src/lib/aigcParse'
import { buildInnerJson, validateFields, emptyFields, buildWrappedJson } from '../src/lib/aigcTypes'
import { writeAigcLabel, verifyIntegrity, makeIntegrityCode, buildXmpPacket, patchXmpPacket } from '../src/lib/aigcWrite'
import { readPngChunks } from '../src/lib/aigcContainers'
import { matchKeywords, normalizeForMatch, classifyPosition, measureInkBand, dedupHits, type OcrKeywordHit } from '../src/lib/ocr'
import { computeVerdict, buildCheckCsv, buildSelfTestRows, buildSelfTestReport, SAMPLE_CASES, type CheckItem } from '../src/lib/detect'
import { assessWork, buildLedgerCsv, emptyWork, buildSampleWorks } from '../src/lib/copyright'
import { sha256Hex, sha256Pure, toUtf8 } from '../src/lib/bytes'

const here = dirname(fileURLToPath(import.meta.url))
const fx = (name: string) => new Uint8Array(readFileSync(join(here, 'fixtures', name)))

let passed = 0
function ok(cond: unknown, msg: string) {
  assert.ok(cond, msg)
  passed++
}
function eq(a: unknown, b: unknown, msg: string) {
  assert.deepEqual(a, b, msg)
  passed++
}

async function main() {
  // ---------- 1. 基础解析 ----------
  const jpg = fx('base.jpg')
  const jr = parseImageMeta(jpg)
  eq(jr.format, 'jpeg', 'JPEG 格式识别')
  eq([jr.width, jr.height], [320, 200], 'JPEG 尺寸')
  eq(jr.labels.length, 0, '基础 JPEG 无隐式标识')
  ok(jr.hasExif, 'JPEG EXIF 存在')
  ok(jr.writable, 'JPEG 可写')
  ok(jr.fields.some((f) => f.value.includes('SAIG TestCam')), '读取 EXIF Software')

  const png = fx('base.png')
  const pr = parseImageMeta(png)
  eq(pr.format, 'png', 'PNG 格式识别')
  eq([pr.width, pr.height], [320, 200], 'PNG 尺寸')
  eq(pr.labels.length, 0, '基础 PNG 无隐式标识')

  const webp = fx('base.webp')
  const wr = parseImageMeta(webp)
  eq(wr.format, 'webp', 'WebP 格式识别')
  eq([wr.width, wr.height], [320, 200], 'WebP 尺寸')
  eq(wr.labels.length, 0, '基础 WebP 无隐式标识')
  ok(wr.writable, 'WebP 可写')

  const alphaWebp = fx('base_alpha.webp')
  const ar = parseImageMeta(alphaWebp)
  eq(ar.format, 'webp', 'VP8L WebP 格式识别')
  eq([ar.width, ar.height], [320, 200], 'VP8L WebP 尺寸')

  // ---------- 2. 字段校验 ----------
  const bad = { ...emptyFields(), ContentProducer: '含 空格', ProduceID: 'ok-1', ContentPropagator: 'ok-1', PropagateID: 'ok-1' }
  ok(validateFields(bad).length > 0, '非法字符被校验拦截')
  const good = { ...emptyFields(), ContentProducer: 'SAIG-Studio', ProduceID: 'SAIG-2026-0001', ContentPropagator: 'SAIG-Studio', PropagateID: 'SAIG-2026-0001' }
  eq(validateFields(good).length, 0, '合规字段通过校验')

  // ---------- 3. 写入 JPEG 并读回 ----------
  const r1 = await writeAigcLabel(jpg, good)
  ok(r1.verification.ok, 'JPEG 写入后读回校验通过：' + r1.verification.mismatches.join('；'))
  eq(r1.updatedInPlace, false, 'JPEG 首次写入为新增段')
  ok(r1.fields.ReservedCode1.startsWith('S256:'), '自动生成完整性校验值')
  ok(r1.verification.integrity?.match === true, '完整性校验值读回一致')
  const r1r = parseImageMeta(r1.bytes)
  eq(r1r.labels.length, 1, '读回仅一份标识')
  eq(r1r.labels[0].scheme, 'xmp-tc260', '标识方案为 xmp-tc260')
  eq(r1r.labels[0].valid, true, '标签字段校验有效')
  eq(r1r.labels[0].fields.ProduceID, 'SAIG-2026-0001', '读回字段一致')
  eq([r1r.width, r1r.height], [320, 200], '写入后尺寸不变')
  ok(r1r.fields.some((f) => f.value.includes('SAIG Tester')), '写入后 EXIF 保留')
  // 图像扫描数据逐字节一致
  const tailOrig = jpg.subarray(jpg.length - 4000)
  const tailNew = r1.bytes.subarray(r1.bytes.length - 4000)
  eq(Buffer.compare(Buffer.from(tailOrig), Buffer.from(tailNew)), 0, 'JPEG 图像数据区逐字节保留')

  // ---------- 4. 幂等更新 ----------
  const good2 = { ...good, ProduceID: 'SAIG-2026-0002', PropagateID: 'SAIG-2026-0002', ReservedCode1: '' }
  const r2 = await writeAigcLabel(r1.bytes, good2)
  ok(r2.verification.ok, 'JPEG 二次写入读回通过')
  eq(r2.updatedInPlace, true, 'JPEG 二次写入原地更新')
  const r2r = parseImageMeta(r2.bytes)
  eq(r2r.labels.length, 1, '重复写入后仅保留一份标识')
  eq(r2r.labels[0].fields.ProduceID, 'SAIG-2026-0002', '原地更新后的字段为新值')
  ok(r2r.fields.some((f) => f.value.includes('SAIG TestCam')), '二次写入后 EXIF 仍保留')
  const xmpSegs = scanJpegSegments(r2.bytes).filter((s) => {
    const head = String.fromCharCode(...r2.bytes.subarray(s.dataStart, Math.min(s.dataStart + 28, s.dataEnd)))
    return s.marker === 0xe1 && head.startsWith('http://ns.adobe.com/xap/1.0/')
  }).length
  eq(xmpSegs, 1, '二次写入未新增额外 XMP APP1')

  // ---------- 5. 已有 TC260 标识 + 其它 XMP 属性 ----------
  const withXmp = fx('with_xmp.jpg')
  const wj = parseImageMeta(withXmp)
  eq(wj.labels.length, 1, '夹具中读取到既有 TC260 标识')
  eq(wj.labels[0].fields.ProduceID, 'old-0001', '读取既有标识字段')
  const r3 = await writeAigcLabel(withXmp, good)
  ok(r3.verification.ok, '已有 XMP 的 JPEG 更新通过')
  eq(r3.updatedInPlace, true, '已有 XMP 的 JPEG 为原地更新')
  const r3r = parseImageMeta(r3.bytes)
  eq(r3r.labels.length, 1, '更新后仍仅一份标识')
  ok(r3r.labels[0].fields.ProduceID === 'SAIG-2026-0001', '更新后字段正确')
  ok(new TextDecoder().decode(r3.bytes).includes('SAIG Test'), '其它 XMP 属性 dc:creator 保留')

  // ---------- 6. 仅有其它 XMP 的 JPEG 追加命名空间 ----------
  const xmpOther = fx('xmp_other.jpg')
  const xo = parseImageMeta(xmpOther)
  eq(xo.labels.length, 0, '其它 XMP 夹具初始无标识')
  const r4 = await writeAigcLabel(xmpOther, good)
  ok(r4.verification.ok, '追加 TC260 命名空间写回校验通过：' + r4.verification.mismatches.join('；'))
  eq(r4.updatedInPlace, true, '已有 XMP 数据包时原地追加')
  const r4r = parseImageMeta(r4.bytes)
  eq(r4r.labels.length, 1, '追加后一份标识')
  const r4text = new TextDecoder().decode(r4.bytes)
  ok(r4text.includes('SAIG Studio') && r4text.includes('SAIG Draw 1.0'), '原有 XMP 内容保留')

  // ---------- 7. PNG 写入与幂等 ----------
  const r5 = await writeAigcLabel(png, good)
  ok(r5.verification.ok, 'PNG 写入读回通过：' + r5.verification.mismatches.join('；'))
  eq(r5.updatedInPlace, false, 'PNG 首次写入为新增块')
  const r5r = parseImageMeta(r5.bytes)
  eq(r5r.labels.length, 1, 'PNG 读回一份标识')
  eq(r5r.labels[0].scheme, 'xmp-tc260', 'PNG 标识方案为 xmp-tc260')
  ok(readPngChunks(r5.bytes).some((c) => c.type === 'iTXt'), 'PNG 含 iTXt 块')
  const r5b = await writeAigcLabel(r5.bytes, good2)
  ok(r5b.verification.ok, 'PNG 二次写入读回通过')
  eq(r5b.updatedInPlace, true, 'PNG 二次写入原地更新')
  eq(parseImageMeta(r5b.bytes).labels.length, 1, 'PNG 二次写入仅一份标识')
  eq(parseImageMeta(r5b.bytes).labels[0].fields.ProduceID, 'SAIG-2026-0002', 'PNG 更新后字段正确')
  // PNG 其它块保留（tEXt Comment 来自夹具？用 IHDR/IDAT 数量核对）
  eq(
    readPngChunks(r5b.bytes).filter((c) => c.type === 'IDAT').length,
    readPngChunks(png).filter((c) => c.type === 'IDAT').length,
    'PNG IDAT 数据块数量不变'
  )
  // 夹具 with_xmp_other.png（其它 XMP）→ 写入后原有 XMP 保留
  const pngOther = parseImageMeta(fx('with_xmp_other.png'))
  if (pngOther.hasXmp) {
    const r5c = await writeAigcLabel(fx('with_xmp_other.png'), good)
    ok(r5c.verification.ok, '其它 XMP 的 PNG 写回通过')
    const rr = parseImageMeta(r5c.bytes)
    ok(rr.labels.length === 1, '其它 XMP 的 PNG 写入后一份标识')
    ok(new TextDecoder().decode(r5c.bytes).includes('SAIG Studio'), 'PNG 原有 XMP 内容保留')
  } else {
    console.log('  [提示] with_xmp_other.png 夹具未包含 XMP（PIL 未写入），跳过该子项')
  }
  // 夹具 with_xmp.png → 原地更新
  const withXmpPng = parseImageMeta(fx('with_xmp.png'))
  if (withXmpPng.labels.length === 1) {
    const r5d = await writeAigcLabel(fx('with_xmp.png'), good)
    eq(r5d.updatedInPlace, true, '已有 XMP 的 PNG 原地更新')
    ok(r5d.verification.ok, '已有 XMP 的 PNG 写回通过')
    eq(parseImageMeta(r5d.bytes).labels.length, 1, '已有 XMP 的 PNG 更新后仅一份标识')
    eq(parseImageMeta(r5d.bytes).labels[0].fields.ProduceID, 'SAIG-2026-0001', '已有 XMP 的 PNG 更新后字段正确')
  } else {
    console.log('  [提示] with_xmp.png 夹具未包含 XMP（PIL 未写入），跳过该子项')
  }

  // ---------- 8. WebP 写入 ----------
  const r6 = await writeAigcLabel(webp, good)
  ok(r6.verification.ok, 'WebP 写入读回通过：' + r6.verification.mismatches.join('；'))
  eq(r6.updatedInPlace, false, 'WebP 简易格式首次写入为新增 VP8X')
  const r6r = parseImageMeta(r6.bytes)
  eq(r6r.labels.length, 1, 'WebP 读回一份标识')
  eq(r6r.labels[0].scheme, 'xmp-tc260', 'WebP 标识方案为 xmp-tc260')
  eq([r6r.width, r6r.height], [320, 200], 'WebP 写入后尺寸不变')
  ok(r6r.format === 'webp', 'WebP 写入后仍为合法 WebP')
  // 校验 RIFF 大小字段
  const riffSize = (r6.bytes[4] | (r6.bytes[5] << 8) | (r6.bytes[6] << 16) | (r6.bytes[7] << 24)) >>> 0
  eq(riffSize, r6.bytes.length - 8, 'WebP RIFF 大小字段正确')
  const r6b = await writeAigcLabel(r6.bytes, good2)
  ok(r6b.verification.ok, 'WebP 二次写入读回通过')
  eq(r6b.updatedInPlace, true, 'WebP 二次写入原地更新')
  eq(parseImageMeta(r6b.bytes).labels.length, 1, 'WebP 二次写入仅一份标识')
  eq(parseImageMeta(r6b.bytes).labels[0].fields.ProduceID, 'SAIG-2026-0002', 'WebP 更新后字段正确')

  const r7 = await writeAigcLabel(alphaWebp, good)
  ok(r7.verification.ok, 'VP8L（含透明）WebP 写入读回通过：' + r7.verification.mismatches.join('；'))
  const r7r = parseImageMeta(r7.bytes)
  eq([r7r.width, r7r.height], [320, 200], 'VP8L WebP 写入后尺寸不变')
  eq(r7r.labels.length, 1, 'VP8L WebP 读回一份标识')

  const withXmpWebp = fx('with_xmp.webp')
  const ww = parseImageMeta(withXmpWebp)
  eq(ww.labels.length, 1, '带 XMP 的 WebP 夹具读回旧标识')
  const r8 = await writeAigcLabel(withXmpWebp, good)
  ok(r8.verification.ok, '带 XMP 的 WebP 更新通过')
  eq(r8.updatedInPlace, true, '带 XMP 的 WebP 原地更新')
  eq(parseImageMeta(r8.bytes).labels.length, 1, '带 XMP 的 WebP 更新后仅一份标识')
  eq(parseImageMeta(r8.bytes).labels[0].fields.ProduceID, 'SAIG-2026-0001', '带 XMP 的 WebP 更新后字段正确')

  // ---------- 9. 防篡改校验 ----------
  const tampered = { ...r1.fields, ProduceID: 'HACKED-0001' }
  const ti = await verifyIntegrity(tampered)
  eq(ti?.match, false, '字段被改动后完整性校验失败')
  const code = await makeIntegrityCode(good)
  eq(code, await makeIntegrityCode({ ...good }), '完整性校验值计算稳定')
  eq((await verifyIntegrity({ ...good, ReservedCode1: code }))?.match, true, '完整性校验正值通过')

  // ---------- 10. 解析健壮性 ----------
  const parsedWrapped = parseAigcJson(buildWrappedJson(good))
  ok(parsedWrapped && parsedWrapped.wrapped === true, '解析外层包装 AIGC JSON')
  ok(parsedWrapped && parsedWrapped.fields.ProduceID === 'SAIG-2026-0001', '解析包装 JSON 字段')
  const inner = buildInnerJson(good)
  const parsedInner = parseAigcJson(inner)
  ok(parsedInner && parsedInner.wrapped === false && parsedInner.fields.Label === '1', '解析内层 JSON')
  const doubleEncoded = JSON.stringify(inner)
  ok(parseAigcJson(doubleEncoded)?.fields.ContentProducer === 'SAIG-Studio', '解析二次编码的 JSON 字符串')

  // 元素形式 XMP 解析
  const elCol = createCollector()
  parseXmpPacket(
    '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:TC260="http://www.tc260.org.cn/ns/AIGC/1.0/"><TC260:AIGC>' +
      buildInnerJson(good) +
      '</TC260:AIGC></rdf:Description></rdf:RDF></x:xmpmeta>',
    elCol
  )
  eq(elCol.labels.length, 1, '解析元素形式的 TC260:AIGC')
  eq(elCol.labels[0].scheme, 'xmp-tc260', '元素形式方案识别')
  eq(elCol.labels[0].fields.ProduceID, 'SAIG-2026-0001', '元素形式字段值')

  // 元素形式原地更新
  const elPacket =
    '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:TC260="http://www.tc260.org.cn/ns/AIGC/1.0/"><TC260:AIGC>{"Label":"2"}</TC260:AIGC><tc260:Other>keep</tc260:Other></rdf:Description></rdf:RDF></x:xmpmeta>'
  const patchedEl = patchXmpPacket(elPacket, inner)
  eq(patchedEl.mode, 'updated', '元素形式原地更新模式')
  ok(patchedEl.packet.includes('<TC260:AIGC>{"Label":"1"'), '元素形式内容被更新')
  ok(patchedEl.packet.includes('<tc260:Other>keep</tc260:Other>'), '元素形式其它属性保留')

  // 无 TC260 命名空间的 XMP → 追加
  const plainPacket = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:format>image/jpeg</dc:format></rdf:Description></rdf:RDF></x:xmpmeta>'
  const patchedPlain = patchXmpPacket(plainPacket, inner)
  eq(patchedPlain.mode, 'added', '追加命名空间模式')
  const colPlain = createCollector()
  parseXmpPacket(patchedPlain.packet, colPlain)
  eq(colPlain.labels.length, 1, '追加后可直接解析出标识')
  ok(patchedPlain.packet.includes('<dc:format>image/jpeg</dc:format>'), '追加时保留原有属性')

  // 生成的 XMP 可被解析
  const colGen = createCollector()
  parseXmpPacket(buildXmpPacket(inner), colGen)
  eq(colGen.labels.length, 1, '新建 XMP 数据包可解析')
  eq(colGen.labels[0].valid, true, '新建 XMP 数据包字段有效')

  // ---------- 11. 显式标识 OCR 关键词与判定规则 ----------
  eq(normalizeForMatch('Al 生成'), 'AI生成', '误读 Al 归一为 AI')
  eq(normalizeForMatch('人 工 章能 生成 合成'), '人工智能生成合成', 'OCR 分词与章能误读归一')
  eq(normalizeForMatch('AlGC'), 'AIGC', '误读 AlGC 归一为 AIGC')
  eq(normalizeForMatch('AlG('), 'AIGC', '误读 AlG( 归一为 AIGC')
  eq(classifyPosition(0.9, 0.9), { position: '右下', atEdge: true }, '右下位置且贴边')
  eq(classifyPosition(0.5, 0.5), { position: '中央', atEdge: false }, '中央位置不贴边')
  eq(classifyPosition(0.5, 0.95), { position: '底部', atEdge: true }, '底部居中贴边')

  const mkHit = (text: string, bbox: { x: number; y: number; w: number; h: number }, conf = 90, pass: any = 'full', W = 1000, H = 800) =>
    matchKeywords(text, bbox, W, H, conf, pass)

  const h1 = mkHit('人工智能生成合成', { x: 700, y: 720, w: 260, h: 48 }, 90) // 6% 右下
  eq(h1.length, 1, '完整表述命中一条 ai-label')
  eq(h1[0].kind, 'ai-label', '完整表述分类为 ai-label')
  eq(h1[0].sizeOk, true, '字高 6% 达标')
  eq(h1[0].atEdge, true, '右下角贴边')
  const h2 = mkHit('Al 生成', { x: 700, y: 720, w: 120, h: 20 }, 90) // 2.5% 右下
  eq(h2[0]?.sizeOk, false, '字高 2.5% 不达标')
  const h3 = mkHit('AI生成', { x: 440, y: 360, w: 120, h: 60 }, 80) // 中央 7.5%
  eq(h3[0]?.atEdge, false, '中央位置不贴边')
  eq(h3[0]?.position, '中央', '中央位置命名')
  eq(mkHit('AI 创新设计大赛', { x: 300, y: 300, w: 400, h: 100 }).filter((h) => h.kind === 'ai-label').length, 0, '活动标题不判为显式标识')
  eq(mkHit('AI课程报名中', { x: 20, y: 20, w: 200, h: 40 }, 90).length, 0, '课程文字不判为标识')
  const hp = mkHit('即梦AI', { x: 900, y: 740, w: 80, h: 24 }, 90)
  ok(hp.some((h) => h.kind === 'platform') && !hp.some((h) => h.kind === 'ai-label'), '平台水印仅作线索，不判显式标识')
  const ha = mkHit('AIGC', { x: 780, y: 720, w: 160, h: 54 }, 65, 'br') // 6.75% 右下
  ok(ha.some((h) => h.kind === 'ambiguous') && ha[0].sizeOk && ha[0].atEdge, 'AIGC 简称类按显式标识核验位置与字高')
  eq(mkHit('AIGC', { x: 780, y: 720, w: 160, h: 54 }, 65, 'br')[0].pass, 'br', '命中保留来源通道')
  eq(mkHit('', { x: 0, y: 0, w: 10, h: 10 }).length, 0, '空文本不命中')

  // 墨迹字高测量：浅色底 + 中间 8 行深色横条（每行 20 个像素），应测得 8 行
  {
    const W = 100, H = 40
    const gray = new Uint8ClampedArray(W * H).fill(240)
    for (let y = 12; y < 20; y++) for (let x = 10; x < 30; x++) gray[y * W + x] = 20
    const band = measureInkBand(gray, W, H, { x: 0, y: 0, w: W, h: H })
    eq(band, { y: 12, h: 8 }, '墨迹字高测量：从行框中剔除留白得到真实字高')
    eq(measureInkBand(gray, W, H, { x: 0, y: 0, w: W, h: 5 }), null, '全背景区域无有效墨迹带')
  }

  // 同一位置全图与局部复核重复命中时，优先保留局部复核结果
  {
    const d1 = mkHit('AI生成', { x: 700, y: 720, w: 120, h: 60 }, 90, 'full')
    const d2 = mkHit('AI生成', { x: 702, y: 722, w: 118, h: 40 }, 85, 'br')
    const dd = dedupHits([...d1, ...d2])
    eq(dd.length, 1, '同处重复命中去重为一条')
    eq(dd[0].pass, 'br', '去重保留局部通道')
  }

  // computeVerdict 场景矩阵
  const baseItem = (over: Partial<CheckItem> = {}): CheckItem => ({
    id: 'x', name: 'x.jpg', size: 1, mime: 'image/jpeg', sha: 's', bytes: new Uint8Array(), dataUrl: '', state: 'ready',
    ocr: { ok: true, hits: [] }, ocrState: 'done', ai: null, aiState: 'idle', override: null, integrity: null, ...over,
  })
  const report = (labels: any[] = []) => ({
    format: 'jpeg' as const, width: 1000, height: 800, labels, fields: [], hasExif: false, hasXmp: false, hasIcc: false,
    hasC2pa: false, hasTrailing: false, trailingBytes: 0, writable: true, notes: [],
  }) as any
  const tcLabel = { scheme: 'xmp-tc260', fieldName: 'TC260:AIGC', fieldType: 'xmp-attr', raw: '{}', fields: { ...emptyFields(), Label: '1', ContentProducer: 'P', ProduceID: 'I', ContentPropagator: 'P', PropagateID: 'I' }, valid: true, issues: [] } as any
  const cases: { name: string; item: CheckItem; want: string; wantExplicit: boolean | 'uncertain' }[] = [
    { name: '右下 6% 完整表述', item: baseItem({ ocr: { ok: true, hits: h1 } }), want: 'compliant', wantExplicit: true },
    { name: '右下 2.5% 偏小', item: baseItem({ ocr: { ok: true, hits: h2 } }), want: 'noncompliant', wantExplicit: true },
    { name: '中央 7.5% 不在边角', item: baseItem({ ocr: { ok: true, hits: h3 } }), want: 'noncompliant', wantExplicit: true },
    { name: '无命中已检测', item: baseItem(), want: 'none', wantExplicit: false },
    { name: '未检测无证据', item: baseItem({ ocr: null, ocrState: 'idle' }), want: 'uncertain', wantExplicit: 'uncertain' },
    { name: '仅隐式标识', item: baseItem({ report: report([tcLabel]) }), want: 'none', wantExplicit: false },
    { name: '人工改判为有（OCR 未命中）', item: baseItem({ override: 'yes' }), want: 'compliant', wantExplicit: true },
    { name: '人工改判为有（几何不达标仍不合规）', item: baseItem({ ocr: { ok: true, hits: h2 }, override: 'yes' }), want: 'noncompliant', wantExplicit: true },
    { name: '人工改判为无', item: baseItem({ ocr: { ok: true, hits: h1 }, override: 'no' }), want: 'none', wantExplicit: false },
    { name: 'AIGC 简称 6.75% 边角', item: baseItem({ ocr: { ok: true, hits: ha } }), want: 'compliant', wantExplicit: true },
  ]
  for (const c of cases) {
    const v = computeVerdict(c.item)
    eq(v.status, c.want, `结论矩阵：${c.name}`)
    eq(v.hasExplicit, c.wantExplicit, `显式判定：${c.name}`)
  }
  {
    const v = computeVerdict(baseItem({ ocr: { ok: true, hits: h1 }, report: report([tcLabel]) }))
    eq(v.hasImplicit, true, '识别出隐式标识')
    ok(v.implicitSummary.includes('Label=1'), '隐式摘要展示 Label 与生产者')
    eq(v.integrity, null, '无 ReserveCode1 时无完整性结果')
  }
  {
    // AI 复核补足：OCR 无命中但视觉确认
    const aiItem = baseItem({
      ocr: { ok: true, hits: [] },
      aiState: 'done',
      ai: { result: { hasExplicitLabel: true, labelText: 'AI生成', position: '右下', heightRatio: 0.07, clear: true, reason: 't' }, model: 'm', latencyMs: 10, at: 1 },
    })
    eq(computeVerdict(aiItem).status, 'compliant', 'AI 复核确认合规标识')
  }
  {
    // 平台水印仅产生提示，不改变未检出结论
    const vm = computeVerdict(baseItem({ ocr: { ok: true, hits: hp } }))
    eq(vm.status, 'none', '仅平台水印时结论为未检出')
    ok(vm.notes.some((n) => n.includes('平台水印')), '平台水印给出线索说明')
  }
  {
    const csv = buildCheckCsv([baseItem({ name: 'a.jpg', sha: 'abc123', report: report([tcLabel]), ocr: { ok: true, hits: h1 }, override: 'yes', overrideReason: '人工目视确认' })])
    ok(csv.startsWith('\uFEFF文件名,格式,尺寸,SHA-256,显式标识判定'), '检测结果 CSV 含表头与 BOM')
    ok(csv.includes('含合规显式标识'), '检测结果 CSV 使用三态结论口径')
    ok(csv.includes('abc123') && csv.includes('人工目视确认'), '检测结果 CSV 含 SHA-256 与人工改判理由')
    const v = computeVerdict(baseItem({ ocr: { ok: true, hits: h1 }, override: 'no', overrideReason: '标识为后期合成水印' }))
    ok(v.status === 'compliant' || v.status === 'noncompliant' || v.status === 'none', '改判后仍返回合法三态结论')
    eq(v.explicitEvidence.some((e) => e.source === 'manual' && e.detail.includes('标识为后期合成水印')), true, '改判理由进入证据链')
  }
  {
    // 8 样张自测：仅载入 2 张时不通过，空列表不抛异常
    const rows0 = buildSelfTestRows([])
    eq(rows0.length, SAMPLE_CASES.length, '自测对照覆盖 8 张样张')
    eq(rows0.filter((r) => r.loaded).length, 0, '未载入时无已载入行')
    const r1 = buildSelfTestReport(rows0, { at: '2026-12-18 10:00:00', totalMs: 12345 })
    ok(r1.startsWith('\uFEFFAIGC 标识判定自测报告'), '自测报告含标题与 BOM')
    ok(r1.includes('0/8') && r1.includes('2026-12-18 10:00:00'), '自测报告含通过数与生成时间')
    const full = SAMPLE_CASES.map((c) => ({
      ...c,
      actual: c.expected,
      actualImplicit: c.expectedImplicit,
      pass: true,
      evidence: 'ok',
      ocrMs: 100,
      loaded: true,
    }))
    const r2 = buildSelfTestReport(full)
    ok(r2.includes('8/8'), '全部符合时报告为 8/8')
    ok(r2.includes('s07_small_label.jpg') && r2.includes('含不合规显式标识'), '自测报告含样张与三态口径')
  }

  // ---------- 12. 版权登记、风险评估与导出 ----------
  const wOk = { ...emptyWork('W-001'), title: '春日海报', author: '张三', sourceType: 'self' as const }
  eq(assessWork(wOk).risk, '低', '自有原创作品风险为低')
  const wAiBad = { ...emptyWork('W-002'), title: 'AI 插画', author: '张三', sourceType: 'ai' as const, tool: 'DeepSeek', explicitLabel: false, implicitLabel: false }
  eq(assessWork(wAiBad).risk, '高', 'AI 作品无显式无隐式风险为高')
  const wAiHalf = { ...emptyWork('W-003'), title: 'AI 插画', author: '张三', sourceType: 'ai' as const, tool: 'DeepSeek', explicitLabel: true, implicitLabel: false }
  eq(assessWork(wAiHalf).risk, '中', 'AI 作品仅显式标识风险为中')
  const wAiOk = { ...emptyWork('W-004'), title: 'AI 插画', author: '张三', sourceType: 'ai' as const, tool: 'DeepSeek', explicitLabel: true, implicitLabel: true }
  eq(assessWork(wAiOk).risk, '低', 'AI 作品显式隐式齐全风险为低')
  const wUnknown = { ...emptyWork('W-005'), title: '来源不明图', author: '张三', sourceType: 'unknown' as const }
  eq(assessWork(wUnknown).risk, '高', '来源不明素材风险为高')
  const wNoPortrait = { ...emptyWork('W-006'), title: '人像', author: '张三', sourceType: 'self' as const, portraitAuth: 'no' as const }
  eq(assessWork(wNoPortrait).risk, '高', '未取得肖像授权风险为高')
  const wCcNc = { ...emptyWork('W-007'), title: 'CC 图', author: '张三', sourceType: 'cc-by-nc' as const, sourceNote: '链接', license: 'CC BY-NC 4.0' }
  eq(assessWork(wCcNc).risk, '中', 'CC BY-NC 素材提示非商业限制')
  ok(assessWork(wCcNc).suggestions.some((s) => s.includes('署名')), 'CC BY 给出署名义务建议')
  const wThird = { ...emptyWork('W-008'), title: '含 logo', author: '张三', sourceType: 'stock' as const, license: '图库订单 123', thirdParty: 'yes' as const }
  eq(assessWork(wThird).risk, '中', '含第三方商标风险为中')
  ok(assessWork(wAiBad).suggestions.length > 0, '高风险给出整改建议')

  const ledger = [wOk, wAiBad, wUnknown]
  const ledCsv = buildLedgerCsv(ledger)
  const head = ledCsv.replace(/^\uFEFF/, '').split('\r\n')[0].split(',')
  eq(head.length, 19, '版权登记表 CSV 共 19 列')
  for (const col of ['作品编号', '作品名称', '素材来源类型', '授权/许可协议', '肖像授权', '显式标识', '隐式标识', '本地风险等级', '整改建议']) {
    ok(head.includes(col), `登记表包含列：${col}`)
  }
  ok(ledCsv.includes('W-002') && ledCsv.includes('高'), '登记表写入风险结论')
  const sCsv = buildLedgerCsv(buildSampleWorks())
  eq(sCsv.replace(/^\uFEFF/, '').trim().split('\r\n').length, 5, '内置 4 条示例作品可导出为 5 行 CSV（含表头）')

  // ---------- SHA-256 纯 JS 兜底（HTTP 非安全上下文 WebCrypto 不可用） ----------
  eq(sha256Pure(new Uint8Array(0)), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', '纯 JS SHA-256 空串标准向量')
  eq(sha256Pure(toUtf8('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', '纯 JS SHA-256 abc 标准向量')
  for (const n of [55, 56, 63, 64, 65, 4096]) {
    const b = new Uint8Array(n)
    for (let i = 0; i < n; i++) b[i] = (i * 31 + 7) & 0xff
    eq(sha256Pure(b), await sha256Hex(b), `纯 JS SHA-256 与 WebCrypto 在 ${n} 字节处一致`)
  }

  console.log(`\n全部通过：${passed} 项断言`)
}

main().catch((e) => {
  console.error('\n测试失败：', e)
  process.exit(1)
})
