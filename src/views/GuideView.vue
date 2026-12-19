<script setup lang="ts">
import { ref } from 'vue'
import Icon from '../components/Icon.vue'
import type { TabKey } from '../lib/nav'

const emit = defineEmits<{ (e: 'navigate', tab: TabKey): void }>()

const SECTIONS = [
  { id: 'position', no: '01', title: '工具定位与红线' },
  { id: 'quickstart', no: '02', title: '快速上手' },
  { id: 'standard', no: '03', title: '规范依据：显式与隐式标识' },
  { id: 'detect', no: '04', title: '显式标识检测原理' },
  { id: 'write', no: '05', title: '隐式标识写入原理' },
  { id: 'copyright', no: '06', title: '版权登记与自查规则' },
  { id: 'opensource', no: '07', title: '开源项目与标准参考' },
  { id: 'privacy', no: '08', title: '隐私、离线与模型说明' },
  { id: 'responsive', no: '09', title: '电脑端与手机端适配' },
]

const activeId = ref('position')

function go(id: string) {
  activeId.value = id
  const el = document.getElementById('g-' + id)
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

function printGuide() {
  window.print()
}
</script>

<template>
  <div class="page guide-page">
    <header class="page-head">
      <div>
        <div class="eyebrow">04 · 使用说明</div>
        <h1 class="page-title">看得懂，验得出，讲得清。</h1>
        <p class="page-desc">
          从国标与 TC260 实践指南出发，说明本工具如何检查显式标识、写入并读回隐式标识、登记素材来源与版权自查，并给出原理、开源参考与离线说明。
        </p>
      </div>
      <div class="head-actions">
        <button class="btn btn-soft" @click="printGuide">
          <Icon name="file" :size="16" />
          <span>打印 / 存为 PDF</span>
        </button>
        <button class="btn btn-primary" @click="emit('navigate', 'check')">
          <Icon name="scan" :size="16" />
          <span>开始标识检测</span>
        </button>
      </div>
    </header>

    <div class="guide-layout">
      <!-- 目录 -->
      <aside class="card toc">
        <div class="toc-hd">
          <Icon name="guide" :size="15" />
          <span>目录</span>
        </div>
        <nav class="toc-list" aria-label="说明目录">
          <button
            v-for="s in SECTIONS"
            :key="s.id"
            class="toc-item"
            :class="{ on: activeId === s.id }"
            @click="go(s.id)"
          >
            <span class="toc-no">{{ s.no }}</span>
            <span class="toc-t">{{ s.title }}</span>
          </button>
        </nav>
        <div class="toc-foot">
          <span class="tiny muted">纯前端本地运行<br />图片与台账不出本机</span>
        </div>
      </aside>

      <!-- 正文 -->
      <div class="guide-body">
        <!-- 01 定位与红线 -->
        <article id="g-position" class="card guide-sec">
          <div class="sec-head">
            <span class="section-tag">01</span>
            <h2 class="sec-h">工具定位与红线</h2>
          </div>
          <p class="lead">
            <strong>墨印</strong>是一款纯前端运行的 AIGC 作品标识与版权自查工具，面向内容创作者与运营者，围绕《人工智能生成合成内容标识办法》与 GB 45438-2025 国标，解决三件事：
          </p>
          <div class="pillar-grid">
            <div class="pillar">
              <span class="pillar-ico"><Icon name="scan" :size="18" /></span>
              <h3>查显式标识</h3>
              <p>本地元数据解析 + 离线 OCR 识别画面边角的“AI 生成 / 人工智能生成合成”等文字，给出三态结论与文字、位置、字高、置信度证据，可人工改判并填理由；另有 8 张内置样张可复现自测。</p>
            </div>
            <div class="pillar">
              <span class="pillar-ico"><Icon name="pen" :size="18" /></span>
              <h3>写 / 读隐式标识</h3>
              <p>按 TC260 XMP 命名空间写入 AIGC 隐式标识，<strong>只增不删</strong>，保留原有 EXIF/XMP 数据；写入后从输出文件字节重新解析读回校验。</p>
            </div>
            <div class="pillar">
              <span class="pillar-ico"><Icon name="ledger" :size="18" /></span>
              <h3>登记素材来源</h3>
              <p>逐件登记生成工具、素材来源与授权许可，本地规则引擎即时评估风险并给出整改建议，登记表可导出通用 CSV（带 BOM）。</p>
            </div>
          </div>

          <div class="note-box bad">
            <Icon name="shield" :size="16" />
            <div>
              <strong>红线声明（不可逾越）</strong>
              <ul class="dot-list">
                <li><strong>不提供任何去除标识的功能</strong>：不删除、不篡改、不绕过他人已写入的显式标识、水印、隐式元数据或 C2PA 凭证；写入模块对已存在的 TC260 标识只做原地更新，对其它元数据只增不删。</li>
                <li><strong>不做人脸识别、不做人物身份识别</strong>；肖像权仅在登记表中由使用者手工确认授权状态。</li>
                <li><strong>测试素材合规</strong>：仅使用自制示例、公开许可素材、AI 生成图或自拍照片，不使用真实监控画面或未授权的真实人物照片。</li>
              </ul>
            </div>
          </div>
          <div class="note-box indigo">
            <Icon name="lock" :size="16" />
            <div>
              <strong>纯前端、本地优先</strong>：元数据解析、OCR、写入、登记、导出全部在浏览器内完成，图片与台账默认不出本机；只有主动点击检测页单图的「AI 复核」时，才通过本地代理把该张图片发送到你在右上角「模型配置」中填写的接口，不点击时全流程可离线完成。
            </div>
          </div>
        </article>

        <!-- 02 快速上手 -->
        <article id="g-quickstart" class="card guide-sec">
          <div class="sec-head">
            <span class="section-tag">02</span>
            <h2 class="sec-h">快速上手</h2>
          </div>
          <p class="lead">四个入口在电脑端位于顶部胶囊导航，在手机端位于底部标签栏，切换时状态保留。</p>

          <div class="step-list">
            <div class="step">
              <span class="step-no">1</span>
              <div>
                <h3>标识检测：先看清，再发布</h3>
                <p>拖入图片，或点击「载入示例样张」一次载入 8 张自制样例。系统自动读取元数据并运行本地 OCR，逐张给出 <strong>含合规显式标识 / 含不合规显式标识 / 未检出具标识</strong> 三态结论并单独标注隐式标识有无；点击卡片打开详情抽屉，查看文字、位置、字高、置信度证据与隐式标识字段，可人工改判并填写理由。8 张样张载入后自动展示期望 vs 实际对照与通过数，可导出判定表 CSV 与自测报告。</p>
              </div>
            </div>
            <div class="step">
              <span class="step-no">2</span>
              <div>
                <h3>标识写入：只增不删，写入可验</h3>
                <p>选择原图（或在检测卡片上点「写入标识」自动带入）。核对 Label 与 ContentProducer / ProduceID，点击「写入隐式标识并下载」，工具会写入 TC260 XMP、从输出文件字节重新解析读回校验并下载新文件，同时展示字段比对与原有元数据保留对比。</p>
              </div>
            </div>
            <div class="step">
              <span class="step-no">3</span>
              <div>
                <h3>版权登记：每一份素材，都有来路</h3>
                <p>登记作品名称、类型、工具/模型、素材来源、授权许可、显式/隐式标识情况与肖像/第三方内容情况。新增或编辑时底部实时显示当前风险评估；保存后本地自动持久化。最后点「导出素材来源登记表 CSV」归档。</p>
              </div>
            </div>
            <div class="step">
              <span class="step-no">4</span>
              <div>
                <h3>使用说明：规范、原理与离线说明</h3>
                <p>即本页。包含标准字段表、检测与写入原理、版权自查规则、开源参考与隐私说明。</p>
              </div>
            </div>
          </div>
        </article>

        <!-- 03 规范依据 -->
        <article id="g-standard" class="card guide-sec">
          <div class="sec-head">
            <span class="section-tag">03</span>
            <h2 class="sec-h">规范依据：显式与隐式标识</h2>
          </div>
          <p class="lead">
            依据《人工智能生成合成内容标识办法》（2025 年 9 月 1 日起施行）、强制性国家标准 <strong>GB 45438-2025《网络安全技术 人工智能生成合成内容标识方法》</strong>，以及全国网络安全标准化技术委员会 <strong>TC260-PG-20259A《网络安全标准实践指南——人工智能生成合成内容标识 服务提供者编码规则》</strong> 与配套元数据实践。
          </p>

          <h3 class="sub-h">3.1 显式标识（用户可见）</h3>
          <div class="doc-table-wrap">
            <table class="doc-table">
              <thead>
                <tr><th>要素</th><th>要求</th><th>本工具如何核验</th></tr>
              </thead>
              <tbody>
                <tr><td>文字内容</td><td>包含“人工智能”“AI”等字样与“生成”“合成”等表述，如“人工智能生成合成”“AI 生成”</td><td>OCR 关键词分类：AI 标识词 + 生成/合成词，或平台标识词</td></tr>
                <tr><td>位置</td><td>位于画面适当位置（通常为边或角），不遮挡主体、不可被裁切</td><td>按文字行框中心点划分四角 / 四边 / 中央区域并给出坐标说明</td></tr>
                <tr><td>文字高度</td><td>不低于画面最短边的 <strong>5%</strong></td><td>像素墨迹字高 ÷ 图片最短边，≥ 5% 合规；4.5%–5% 提示临界</td></tr>
                <tr><td>清晰可辨</td><td>与背景有足够对比、完整可读</td><td>OCR 置信度阈值 + 可选 AI 视觉复核的 clear / labelText 判断</td></tr>
              </tbody>
            </table>
          </div>

          <h3 class="sub-h">3.2 隐式标识（文件元数据）</h3>
          <p>隐式标识写入文件元数据，内容为统一 JSON 结构：</p>
          <pre class="code-block">{
  "AIGC": {
    "Label": "1",
    "ContentProducer": "SAIG-Studio",
    "ProduceID": "SAIG-20261218-A1B2C3",
    "ReservedCode1": "S256:9F2C…（40 位十六进制）",
    "ContentPropagator": "SAIG-Studio",
    "PropagateID": "SAIG-20261218-A1B2C3",
    "ReservedCode2": ""
  }
}</pre>
          <div class="doc-table-wrap">
            <table class="doc-table">
              <thead>
                <tr><th>字段</th><th>含义</th><th>本工具约定</th></tr>
              </thead>
              <tbody>
                <tr><td class="mono">Label</td><td>生成合成属性：1 属于 AI 生成合成；2 可能属于；3 疑似属于</td><td>默认 1；界面提供 1 / 2 / 3 三选并解释含义</td></tr>
                <tr><td class="mono">ContentProducer</td><td>生成合成内容制作主体（机构 / 个人标识）</td><td>默认 <code>SAIG-Studio</code>，可自定义</td></tr>
                <tr><td class="mono">ProduceID</td><td>制作编号，溯源用唯一编号</td><td>自动生成 <code>SAIG-日期-SHA256前6位</code>，与文件内容绑定</td></tr>
                <tr><td class="mono">ReservedCode1</td><td>预留字段 1</td><td>默认写入 <code>S256:</code> + 防篡改校验值（见 3.4）</td></tr>
                <tr><td class="mono">ContentPropagator</td><td>传播主体；首次写入时可与制作主体一致</td><td>默认与 ContentProducer 相同，可单独填写</td></tr>
                <tr><td class="mono">PropagateID</td><td>传播编号；首次写入时可与 ProduceID 一致</td><td>默认与 ProduceID 相同，可单独填写</td></tr>
                <tr><td class="mono">ReservedCode2</td><td>预留字段 2</td><td>可留空，可填写自定义追溯码</td></tr>
              </tbody>
            </table>
          </div>

          <h3 class="sub-h">3.3 写入位置与 TC260 XMP 命名空间</h3>
          <ul class="dot-list">
            <li><strong>JPEG</strong>：写入 APP1 XMP 段（标识头 <code>http://ns.adobe.com/xap/1.0/\0</code>）；已有 XMP 则在原段内更新。</li>
            <li><strong>PNG</strong>：写入 <code>iTXt</code> 块，关键词为 <code>XML:com.adobe.xmp</code>；若原有块为压缩 iTXt，则解压合并后重建为未压缩块，保留其余文本块。</li>
            <li><strong>WebP</strong>：写入 RIFF <code>XMP </code> 块，并在 <code>VP8X</code> 扩展头中置位 XMP 标志位（0x04）；无 VP8X 时按规范补齐。</li>
            <li><strong>XMP 命名空间</strong>：<code>xmlns:TC260="http://www.tc260.org.cn/ns/AIGC/1.0/"</code>，属性值或元素内容为<strong>内层 JSON</strong>（不包含外层 <code>"AIGC"</code> 包装）；若文档中已有其它命名空间与属性，仅新增或修改 TC260 属性，<strong>不整体覆盖</strong>。</li>
            <li><strong>唯一性</strong>：同一文件只保留一份隐式标识；重复写入时在原位置更新，不重复追加。</li>
            <li><strong>备选方案</strong>：JPEG / WebP 可存 EXIF <code>UserComment</code>，PNG 可存 <code>tEXt</code>，值为带外层 <code>"AIGC"</code> 包装的完整 JSON。本工具检测阶段对两种形式均可识别并分组展示。</li>
            <li><strong>字符约束</strong>：字段值限定为可打印 ASCII（<code>/^[\x21-\x5B\x5D-\x7E]*$/</code>，不含空格、反斜杠与中文），界面实时校验并提示非法字符。</li>
          </ul>

          <h3 class="sub-h">3.4 防篡改校验值（ReservedCode1）</h3>
          <p>
            为便于事后发现标识被改动，默认将 <code>ReservedCode1</code> 写为 <code>S256:</code> + 40 位十六进制：计算时先把 <code>ReservedCode1</code> 与 <code>ReservedCode2</code> 置空，将内层 7 字段按固定顺序序列化后取 SHA-256，拼接为 <code>S256:</code> + 摘要前 40 位十六进制。检测与读回时按相同规则复算比对：一致显示「完整性校验通过」，不一致提示「标识字段可能被改动」。若用户手动填写了非 <code>S256:</code> 格式的 ReservedCode1，则自动关闭校验值写入、保留原值。
          </p>
        </article>

        <!-- 04 检测原理 -->
        <article id="g-detect" class="card guide-sec">
          <div class="sec-head">
            <span class="section-tag">04</span>
            <h2 class="sec-h">显式标识检测原理</h2>
          </div>
          <p class="lead">
            单靠 OCR 或单靠大模型都会误判：中央大字容易被当成标识，小字号的边角文字容易被漏检，艺术字或低对比度文字模型也可能看错。因此本工具采用<strong>「本地元数据 + 本地 OCR + 可选 AI 视觉」证据 + 人工改判兜底</strong> 合成三态结论，每条结论都给出可核对的证据。
          </p>

          <div class="layer-grid">
            <div class="layer">
              <div class="layer-hd"><span class="layer-no">A</span><span>本地元数据解析</span><span class="badge badge-outline">离线</span></div>
              <ul class="dot-list">
                <li>按魔数识别 JPEG / PNG / WebP，并解析 EXIF、XMP、PNG 文本块、WebP RIFF 块、C2PA 清单标记与文件尾附加数据。</li>
                <li>提取 TC260 <code>AIGC</code> 隐式标识与备选方案字段，区分「TC260 XMP 属性 / 元素」与「EXIF UserComment / PNG tEXt 外层包装 JSON」。</li>
                <li>校验字段完整性（<code>S256:</code>）与必填字段是否齐全，计算文件 SHA-256 作为检测缓存键。</li>
              </ul>
            </div>
            <div class="layer">
              <div class="layer-hd"><span class="layer-no">B</span><span>本地 OCR 识别</span><span class="badge badge-outline">离线</span></div>
              <ul class="dot-list">
                <li>使用 <code>@paddleocr/paddleocr-js</code>（PP-OCRv6_tiny 检测 + 识别 ONNX 模型）与 <code>onnxruntime-web</code> WASM，模型与运行时随项目分发在 <code>public/ocr/</code>，在浏览器 Worker 内离线运行，不上传图片。</li>
                <li><strong>单次全图检测</strong>：PaddleOCR 文本检测（DB）一次定位画面中所有文字行，再逐行做方向矫正与文字识别（CRNN），对边角小字与复杂背景上的文字召回更稳。</li>
                <li><strong>像素墨迹字高校准</strong>：在识别行框内按灰度中位数取背景，逐行统计与背景差异明显的像素，取最长连续文字带作为真实字高，避免检测框留白造成字高虚高。</li>
                <li>关键词分三类：<strong>AI 标识词</strong>（人工智能、AI、AIGC + 生成/合成/制作等，含常见误读归一化，如 Al→AI、人工章能→人工智能）、<strong>平台水印</strong>（仅作来源线索，不直接判为显式标识）、<strong>干扰词</strong>（培训/课程/讲座等上下文，不判为标识）。</li>
                <li>输出每个命中的文字行、位置（左上/右上/左下/右下/上边/下边/中央等）、字高占最短边比例、是否贴边、OCR 置信度。</li>
              </ul>
            </div>
            <div class="layer">
              <div class="layer-hd"><span class="layer-no">C</span><span>AI 视觉复核</span><span class="badge badge-indigo">可选 · 联网</span></div>
              <ul class="dot-list">
                <li>点击「AI 复核」后，经本地代理调用你在右上角「模型配置」中填写的多模态模型接口（需支持图片输入），让模型指出画面中是否存在显式标识及其文字、位置、字高比例与清晰度。</li>
                <li>用于两种情况：OCR 未识别但画面疑似有艺术字/倾斜文字；OCR 命中文字但无法确认是否为 AI 标识（干扰项）。</li>
                <li>返回结构化 JSON，展示在详情抽屉的「AI 复核」卡片中，与 OCR 证据并列，供人工参考。</li>
              </ul>
            </div>
          </div>

          <h3 class="sub-h">4.1 判定规则</h3>
          <div class="doc-table-wrap">
            <table class="doc-table">
              <thead>
                <tr><th>情形</th><th>结论</th><th>说明</th></tr>
              </thead>
              <tbody>
                <tr><td>OCR（或可选的 AI 视觉复核）确认存在合规标识</td><td><span class="badge badge-ok">含合规显式标识</span></td><td>文字内容正确、位于边角、字高 ≥ 最短边 5%、清晰可辨；同时单独标注隐式标识有无</td></tr>
                <tr><td>存在 AI 标识文字但位置/字号/清晰度不达标</td><td><span class="badge badge-bad">含不合规显式标识</span></td><td>例如字高低于 5%、位于非边角区域；给出具体原因与实测字高</td></tr>
                <tr><td>未找到显式标识</td><td><span class="badge badge-outline">未检出具标识</span></td><td>可能是未添加，也可能是艺术字超出 OCR 能力；仍单独标注隐式标识有无，可人工改判</td></tr>
                <tr><td>OCR 尚未完成、样本过小无法识别，或 OCR 与可选 AI 证据冲突且未人工改判</td><td><span class="badge badge-warn">待检测</span></td><td>详情抽屉展示双方证据，由人工确认含 / 不含并填写改判理由</td></tr>
              </tbody>
            </table>
          </div>
          <div class="note-box">
            <Icon name="info" :size="15" />
            <div>
              <strong>优先级与缓存</strong>：人工改判（含理由）&gt; OCR 几何核验结论 &gt; 可选 AI 视觉结论；检测结果按文件 SHA-256 缓存到本机 localStorage，同一文件重复拖入无需重新 OCR。点击「清空」会同时清除界面缓存（重新上传仍会复用同机缓存）。
            </div>
          </div>
          <div class="note-box warn">
            <Icon name="alert" :size="15" />
            <div>
              <strong>已知边界</strong>：OCR 对高度艺术化、极端倾斜、半透明渐隐或被图案严重干扰的文字可能漏检；小于约 1.5% 短边的文字基本不可读。本工具只作提示与证据留档，不自动定性；遇到争议图片请查看证据并人工改判，不要将其等同于监管认定。
            </div>
          </div>
        </article>

        <!-- 05 写入原理 -->
        <article id="g-write" class="card guide-sec">
          <div class="sec-head">
            <span class="section-tag">05</span>
            <h2 class="sec-h">隐式标识写入原理</h2>
          </div>
          <p class="lead">
            写入模块以 <code>Uint8Array</code> 直接操作文件容器字节，核心原则是<strong>「只增不删」</strong>：除了新增或更新本工具的 TC260 隐式标识，不对原文件的图像数据、EXIF、其它 XMP 属性、色彩信息与附加段做任何删除。
          </p>
          <div class="doc-table-wrap">
            <table class="doc-table">
              <thead>
                <tr><th>格式</th><th>写入位置</th><th>重复写入</th><th>保留策略</th></tr>
              </thead>
              <tbody>
                <tr>
                  <td><strong>JPEG</strong></td>
                  <td>APP1 XMP 段（<code>http://ns.adobe.com/xap/1.0/\0</code>）</td>
                  <td>原地更新段内 TC260 属性</td>
                  <td>其余 APPn、EXIF、量化表、扫描数据与注释全部原样保留</td>
                </tr>
                <tr>
                  <td><strong>PNG</strong></td>
                  <td><code>iTXt</code> 文本块（<code>XML:com.adobe.xmp</code>）</td>
                  <td>原地更新既有 XMP 文本块</td>
                  <td>其余文本块、色彩块、ICC、EXIF 与 IDAT 全部保留；压缩 iTXt 会解压合并后重建为未压缩 iTXt</td>
                </tr>
                <tr>
                  <td><strong>WebP</strong></td>
                  <td>RIFF <code>XMP </code> 块 + <code>VP8X</code> 标志位 0x04</td>
                  <td>原地更新既有 XMP 块</td>
                  <td>VP8 / VP8L / ALPH / ICCP / EXIF / ANIM 等块原样保留；无 VP8X 时按规范补齐扩展头</td>
                </tr>
              </tbody>
            </table>
          </div>

          <h3 class="sub-h">5.1 写入后自动读回校验</h3>
          <ol class="num-list">
            <li>写入完成后，工具<strong>重新解析刚生成的文件字节</strong>，而不是直接相信写入函数的内存状态。</li>
            <li>逐字段比对 7 个字段的期望值与读回值，不一致的字段以红字标出。</li>
            <li>复算 <code>ReservedCode1</code> 完整性校验值，确认写入未被截断或损坏。</li>
            <li>对比写入前后的元数据快照，展示「原有 EXIF / XMP 其它属性 / C2PA / 尺寸」是否保持不变，验证只增不删。</li>
            <li>将新文件下载到本地后，可点击「去检测复验」重新上传，查看隐式标识是否被独立解析出来。</li>
          </ol>
          <div class="note-box ok">
            <Icon name="checkCircle" :size="15" />
            <div>
              <strong>为什么不用「先删后写」？</strong>删除原元数据会破坏拍摄设备信息、版权声明、色彩配置乃至他人已写入的隐式标识，既不合规也不安全。本工具单元测试（<code>tests/meta.test.ts</code>）覆盖 JPEG / PNG / WebP 的写入、原地更新、其它 XMP 属性保留、透明 WebP、读写往返一致性等断言。
            </div>
          </div>

          <h3 class="sub-h">5.2 为什么不做“显式标识加字 / 副本导出”</h3>
          <p>
            工具聚焦三件事：查显式、写/读隐式、登记素材来源。在画面上加字并重新编码会改变像素与压缩参数，可能破坏原有隐式元数据，也容易引来“改写他人作品标识”的合规争议；显式标识应由创作或发布流程在画面中直接添加。因此本工具不提供画面绘制导出，只负责核验显式标识是否合规，以及为原文件写入可读回的隐式标识。
          </p>
        </article>

        <!-- 06 版权登记与自查规则 -->
        <article id="g-copyright" class="card guide-sec">
          <div class="sec-head">
            <span class="section-tag">06</span>
            <h2 class="sec-h">版权登记与自查规则</h2>
          </div>
          <p class="lead">
            版权台账按「一件作品一条记录」登记，本地规则引擎依据标识完整性、素材来源、肖像授权、第三方内容与登记完整性五个维度给出<strong>高 / 中 / 低</strong>三级风险与整改建议。
          </p>

          <h3 class="sub-h">6.1 素材来源类型与主要义务</h3>
          <div class="doc-table-wrap">
            <table class="doc-table">
              <thead>
                <tr><th>来源类型</th><th>典型风险</th><th>使用义务 / 提示</th></tr>
              </thead>
              <tbody>
                <tr><td>自有原创 / 自行拍摄</td><td><span class="badge badge-ok">低</span></td><td>留存原始文件与创作记录；画面含可识别人物时须确认肖像授权</td></tr>
                <tr><td>AI 生成</td><td><span class="badge badge-bad">高</span>（缺标时）</td><td>需显式 + 隐式标识齐全；填写生成工具/模型名称；发布时保留原文件元数据</td></tr>
                <tr><td>CC0 / 公有领域</td><td><span class="badge badge-ok">低</span></td><td>可自由使用，建议记录来源链接或数据集名称</td></tr>
                <tr><td>CC BY / BY-SA</td><td><span class="badge badge-warn">中</span>（缺署名时）</td><td>署名原作者、注明许可协议与链接；BY-SA 改编作品需以相同协议发布</td></tr>
                <tr><td>CC BY-NC</td><td><span class="badge badge-warn">中</span></td><td>不得用于商业目的或商业宣传</td></tr>
                <tr><td>CC BY-ND</td><td><span class="badge badge-warn">中</span></td><td>禁止改编、混剪或二次创作</td></tr>
                <tr><td>正版图库 / 书面授权</td><td><span class="badge badge-ok">低</span>（凭证齐全时）</td><td>核对授权范围、是否含商用、有效期并留存凭证编号</td></tr>
                <tr><td>来源不明</td><td><span class="badge badge-bad">高</span></td><td>不建议直接发布或商用，应追溯来源或更换素材</td></tr>
              </tbody>
            </table>
          </div>

          <h3 class="sub-h">6.2 触发高风险的规则</h3>
          <ul class="dot-list">
            <li>AI 生成作品<strong>既无显式标识也无隐式标识</strong>；</li>
            <li>素材来源不明；</li>
            <li>画面含可识别自然人且<strong>未取得肖像授权</strong>（涉及未成年人须监护人同意）。</li>
          </ul>
          <p>触发中风险的典型情况：AI 作品缺少显式或隐式标识之一、未填写生成工具/模型、CC 许可素材缺少来源链接/许可版本/署名、CC BY-NC 用于商业场景、CC BY-ND 被改编、授权凭证缺失、第三方作品/商标元素未确认、肖像授权待核实、未填写作品名称等。</p>

          <h3 class="sub-h">6.3 导出内容</h3>
          <div class="pillar-grid">
            <div class="pillar">
              <span class="pillar-ico"><Icon name="download" :size="17" /></span>
              <h3>素材来源登记表 CSV</h3>
              <p>带 UTF-8 BOM，19 列覆盖作品信息、素材来源、授权许可、显式/隐式标识、隐式编号、风险等级、问题说明与整改建议，可直接用 Excel / WPS 打开归档。</p>
            </div>
            <div class="pillar">
              <span class="pillar-ico"><Icon name="lock" :size="17" /></span>
              <h3>本地自动持久化</h3>
              <p>台账与检测结果保存在本机浏览器 localStorage（<code>saig25.ledger.v1</code> / <code>saig25.detectcache.v4</code>），不上传；换机或清理浏览器前请先导出 CSV 留档。</p>
            </div>
            <div class="pillar">
              <span class="pillar-ico"><Icon name="stamp" :size="17" /></span>
              <h3>检测判定表与自测报告</h3>
              <p>检测页可导出当前全部图片的判定表 CSV（含人工改判与理由），以及 8 张样张期望 vs 实际的离线自测报告。</p>
            </div>
          </div>
        </article>

        <!-- 07 开源参考 -->
        <article id="g-opensource" class="card guide-sec">
          <div class="sec-head">
            <span class="section-tag">07</span>
            <h2 class="sec-h">开源项目与标准参考</h2>
          </div>
          <p class="lead">设计本工具前调研了 AIGC 标识与溯源方向的公开项目、库与标准，参考其思路后自研核心字节级实现，并如实标注哪些直接使用、哪些仅作参考。</p>
          <div class="ref-list">
            <div class="ref-item">
              <div class="ref-hd"><span class="ref-name">UniMark</span><span class="badge badge-outline">参考</span><span class="ref-meta mono">arXiv:2512.12324</span></div>
              <p>面向 AIGC 内容标注的统一评测基准与数据集，梳理了显式标识、隐式元数据、水印等标注方式。本工具参考其“显式 / 隐式”分类思路与典型场景构造 8 张测试样例，覆盖齐全、缺项、干扰文字、字号不达标等边界。</p>
            </div>
            <div class="ref-item">
              <div class="ref-hd"><span class="ref-name">aigc-metadata</span><span class="badge badge-outline">参考</span><span class="ref-meta mono">npm</span></div>
              <p>AIGC 元数据写入工具包，提供 XMP / EXIF 等隐式标识写入方案。本工具参考其字段组织方式与备选方案思路，但没有直接依赖，核心写入与解析由本项目在 <code>src/lib/aigc*.ts</code> 中自行实现，以便精确控制“只增不删”的字节保留行为。</p>
            </div>
            <div class="ref-item">
              <div class="ref-hd"><span class="ref-name">c2pa-js / c2pa-web</span><span class="badge badge-outline">参考</span><span class="ref-meta mono">Content Authenticity Initiative</span></div>
              <p>内容来源与真实性（Content Credentials）的官方 JS/WASM 实现。本工具参考其“内容清单 + 哈希 + 保留原始数据”的防篡改与溯源思路，并在检测阶段识别文件中的 C2PA 清单标记、提示保留；本工具<strong>不提供</strong>任何移除或篡改 C2PA 的能力。</p>
            </div>
            <div class="ref-item">
              <div class="ref-hd"><span class="ref-name">PaddleOCR.js + ONNX Runtime Web</span><span class="badge badge-ok">直接使用</span><span class="ref-meta mono">Apache-2.0 / MIT</span></div>
              <p>浏览器内离线 OCR 引擎：<code>@paddleocr/paddleocr-js</code> 在 Web Worker 中运行 PP-OCRv6_tiny 检测与识别 ONNX 模型，<code>onnxruntime-web</code> 提供 WASM 推理运行时；模型与运行时文件均随项目分发在 <code>public/ocr/</code>，不联网即可识别画面文字。</p>
            </div>
            <div class="ref-item">
              <div class="ref-hd"><span class="ref-name">exifr / piexifjs</span><span class="badge badge-outline">参考</span><span class="ref-meta mono">npm</span></div>
              <p>常用 EXIF 读取 / 写入库。本工具参考其容器解析边界，但为了零运行时依赖与严格的字节保留控制，采用自研的 JPEG / PNG / WebP 容器解析与元数据提取，并用单元测试覆盖边界情况。</p>
            </div>
            <div class="ref-item">
              <div class="ref-hd"><span class="ref-name">GB 45438-2025 与 TC260-PG-20259A</span><span class="badge badge-indigo">依据</span><span class="ref-meta mono">国家标准 / 实践指南</span></div>
              <p>《网络安全技术 人工智能生成合成内容标识方法》规定显式标识的内容、位置、字高（不低于最短边 5%）等要求；《网络安全标准实践指南——人工智能生成合成内容标识 服务提供者编码规则》给出隐式标识 JSON 字段与 TC260 XMP 命名空间约定。另参考《人工智能生成合成内容标识办法》《互联网信息服务深度合成管理规定》《生成式人工智能服务管理暂行办法》等法规要求。</p>
            </div>
          </div>
        </article>

        <!-- 08 隐私与模型 -->
        <article id="g-privacy" class="card guide-sec">
          <div class="sec-head">
            <span class="section-tag">08</span>
            <h2 class="sec-h">隐私、离线与模型说明</h2>
          </div>
          <div class="pillar-grid">
            <div class="pillar">
              <span class="pillar-ico"><Icon name="lock" :size="18" /></span>
              <h3>本地完成的事</h3>
              <p>图片元数据解析、离线 OCR、隐式标识写入与读回、版权登记、本地规则评估、CSV 与自测报告导出，全部在浏览器内完成，图片与台账默认不出本机。台账保存在 localStorage（键名 <code>saig25.ledger.v1</code>），检测缓存键名 <code>saig25.detectcache.v4</code>，最多保留 200 条。</p>
            </div>
            <div class="pillar">
              <span class="pillar-ico"><Icon name="sparkle" :size="18" /></span>
              <h3>什么时候联网调用模型</h3>
              <p>只有主动点击检测页单图的「AI 复核」时才会请求同源地址 <code>/api/ai/vision-label</code>：把该张被检测图以 data URL 发送到你在右上角「模型配置」中填写的 OpenAI 兼容接口与模型，作为 OCR 的补充证据。不点击则不发起任何外部请求，检测、写入、登记、导出与自测全部可离线完成。</p>
            </div>
            <div class="pillar">
              <span class="pillar-ico"><Icon name="shield" :size="18" /></span>
              <h3>模型配置与 API Key 如何保管</h3>
              <p>右上角「模型配置」可填写接口地址、模型名称与 API Key，仅保存在本机浏览器 localStorage（键名 <code>saig25.aiconfig.v1</code>），请求经本地服务 <code>/api/ai</code> 转发，不写入前端源码或构建产物。也支持环境变量 <code>SAIG_API_KEY</code> 或本机 <code>%LOCALAPPDATA%\SAIG25\key</code> 作为兜底。未配置时 AI 复核提示先配置，本地检测、写入、登记与导出仍全部可用。</p>
            </div>
          </div>
          <div class="note-box">
            <Icon name="info" :size="15" />
            <div>
              本工具不引入第三方统计、广告、外部字体或外链图片，图标全部为内联 SVG；支持浅色与深色主题切换（右上角按钮），偏好仅保存在本机浏览器。
            </div>
          </div>
        </article>

        <!-- 09 双端适配 -->
        <article id="g-responsive" class="card guide-sec">
          <div class="sec-head">
            <span class="section-tag">09</span>
            <h2 class="sec-h">电脑端与手机端适配</h2>
          </div>
          <p class="lead">以 920px 为断点，不是简单缩放，而是按两种使用场景重新组织导航、信息密度与操作方式。</p>
          <div class="doc-table-wrap">
            <table class="doc-table">
              <thead>
                <tr><th>模块</th><th>电脑端（&gt; 920px）</th><th>手机端（≤ 920px）</th></tr>
              </thead>
              <tbody>
                <tr><td>导航</td><td>顶部 64px 顶栏，胶囊导航 + 可选 AI 状态胶囊</td><td>隐藏顶部导航，固定底部 Tab 栏，适配安全区，单手可达</td></tr>
                <tr><td>标识检测</td><td>两列卡片 + 右侧 500px 详情抽屉，自测对照独立面板</td><td>单列卡片，详情为全屏抽屉，统计格自动压缩，自测表横向滚动</td></tr>
                <tr><td>标识写入</td><td>居中单列：原文件 → 字段 → 写入，读回结果随写入展示</td><td>单列流式排布，按钮通栏，输入框 16px 防聚焦放大</td></tr>
                <tr><td>版权登记</td><td>概览卡片 + 作品卡片列表，新增/编辑为居中双列弹窗</td><td>上下堆叠，弹窗变为底部弹出圆角面板，按钮通栏</td></tr>
                <tr><td>使用说明</td><td>左侧粘性目录，正文宽栏阅读</td><td>目录变为横向滑动章节条，表格可横向滚动</td></tr>
                <tr><td>细节</td><td>键盘 Esc 关闭弹层，hover 反馈</td><td>输入框 16px 防 iOS 聚焦放大，触控目标 ≥ 34px，Toast 移至底部导航上方</td></tr>
              </tbody>
            </table>
          </div>
        </article>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 布局：左目录 + 右正文 */
.guide-layout { display: grid; grid-template-columns: 232px minmax(0, 1fr); gap: 20px; align-items: start; }

.toc { position: sticky; top: 84px; padding: 14px 10px 12px; display: flex; flex-direction: column; gap: 8px; }
.toc-hd { display: flex; align-items: center; gap: 6px; padding: 0 8px 6px; font-size: 12px; font-weight: 600; letter-spacing: 0.14em; color: var(--muted); border-bottom: 1px solid var(--line-2); }
.toc-list { display: flex; flex-direction: column; gap: 1px; }
.toc-item { display: flex; align-items: center; gap: 8px; width: 100%; padding: 8px 8px; border: 0; border-radius: 8px; background: transparent; text-align: left; font-size: 13px; line-height: 1.4; color: var(--ink-2); transition: background 0.15s, color 0.15s; cursor: pointer; }
.toc-item:hover { background: var(--hover-soft); color: var(--ink); }
.toc-no { font-family: var(--mono); font-size: 10.5px; color: var(--faint); flex: none; }
.toc-item.on { background: var(--red-soft); color: var(--red-ink); font-weight: 600; }
.toc-item.on .toc-no { color: var(--red); }
.toc-foot { padding: 8px 8px 2px; border-top: 1px solid var(--line-2); line-height: 1.7; }

.guide-body { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.guide-sec { padding: 26px 30px 28px; scroll-margin-top: 86px; }
.sec-head { display: flex; align-items: center; gap: 10px; margin-bottom: 14px; }
.sec-h { margin: 0; font-family: var(--serif); font-size: 22px; font-weight: 700; letter-spacing: 0.01em; line-height: 1.3; }
.lead { font-size: 14px; line-height: 1.85; color: var(--ink-2); margin: 0 0 14px; }
.guide-sec p { font-size: 13.5px; line-height: 1.8; color: var(--ink-2); }
.sub-h { display: flex; align-items: center; gap: 8px; margin: 22px 0 10px; font-family: var(--serif); font-size: 16px; font-weight: 700; color: var(--ink); }
.sub-h::before { content: ""; width: 3px; height: 15px; border-radius: 2px; background: var(--red); flex: none; }
.guide-sec :not(pre) > code, .guide-sec p code, .guide-sec li code, .guide-sec td code { font-family: var(--mono); font-size: 0.9em; background: var(--code-bg); padding: 1px 5px; border-radius: 4px; color: var(--ink); word-break: break-all; }

/* 三件事卡片 */
.pillar-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin: 14px 0 16px; }
.pillar { border: 1px solid var(--line-2); background: var(--card-2); border-radius: 13px; padding: 14px 14px 13px; display: flex; flex-direction: column; gap: 6px; }
.pillar-ico { width: 34px; height: 34px; border-radius: 10px; background: var(--red-soft); color: var(--red-ink); display: grid; place-items: center; margin-bottom: 2px; }
.pillar h3 { margin: 0; font-family: var(--serif); font-size: 15px; font-weight: 700; }
.pillar p { margin: 0; font-size: 12.5px; line-height: 1.7; color: var(--muted); }
.pillar p strong { color: var(--ink-2); }

.dot-list { margin: 0; padding: 0 0 0 1.1em; display: flex; flex-direction: column; gap: 5px; font-size: 13px; line-height: 1.75; color: var(--ink-2); }
.dot-list li::marker { color: var(--red); }
.num-list { margin: 0 0 14px; padding-left: 1.3em; display: flex; flex-direction: column; gap: 5px; font-size: 13px; line-height: 1.75; color: var(--ink-2); }
.num-list li::marker { color: var(--red); font-family: var(--mono); font-size: 12px; }

/* 步骤 */
.step-list { display: flex; flex-direction: column; gap: 12px; }
.step { display: flex; gap: 14px; padding: 14px 16px; border: 1px solid var(--line-2); border-radius: 13px; background: var(--card-2); }
.step-no { flex: none; width: 28px; height: 28px; border-radius: 50%; background: var(--ink); color: var(--paper-2); font-family: var(--serif); font-weight: 700; font-size: 14px; display: grid; place-items: center; }
.step h3 { margin: 2px 0 5px; font-family: var(--serif); font-size: 15.5px; font-weight: 700; line-height: 1.4; }
.step p { margin: 0; font-size: 13px; line-height: 1.78; color: var(--ink-2); }

/* 表格 */
.doc-table-wrap { overflow-x: auto; border: 1px solid var(--line); border-radius: 12px; background: var(--input-bg); margin: 8px 0 14px; -webkit-overflow-scrolling: touch; }
.doc-table { width: 100%; border-collapse: collapse; font-size: 12.5px; line-height: 1.65; min-width: 520px; }
.doc-table th { text-align: left; font-weight: 600; color: var(--muted); font-size: 11.5px; letter-spacing: 0.06em; padding: 9px 12px; background: var(--card-2); border-bottom: 1px solid var(--line-2); white-space: nowrap; }
.doc-table td { padding: 9px 12px; vertical-align: top; color: var(--ink-2); border-bottom: 1px solid var(--line-2); }
.doc-table tr:last-child td { border-bottom: 0; }
.doc-table td:first-child { color: var(--ink); font-weight: 500; white-space: nowrap; }
.doc-table td.mono { font-family: var(--mono); font-size: 12px; font-weight: 500; }

.code-block { margin: 8px 0 14px; padding: 14px 16px; background: #202723; color: #e9e3d3; border-radius: 12px; font-family: var(--mono); font-size: 12px; line-height: 1.75; overflow-x: auto; border: 1px solid #2d3631; }

/* 三层证据 */
.layer-grid { display: flex; flex-direction: column; gap: 10px; margin: 14px 0; }
.layer { border: 1px solid var(--line-2); border-radius: 13px; background: var(--card-2); padding: 13px 15px; }
.layer-hd { display: flex; align-items: center; gap: 8px; font-family: var(--serif); font-weight: 700; font-size: 14.5px; margin-bottom: 8px; }
.layer-hd .badge { margin-left: auto; }
.layer-no { width: 22px; height: 22px; border-radius: 6px; background: var(--ink); color: var(--paper-2); font-family: var(--mono); font-size: 11.5px; display: grid; place-items: center; flex: none; }
.layer .dot-list { font-size: 12.5px; }

/* 开源参考 */
.ref-list { display: flex; flex-direction: column; gap: 10px; margin-top: 12px; }
.ref-item { border: 1px solid var(--line-2); border-radius: 12px; background: var(--card-2); padding: 12px 14px; }
.ref-hd { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 5px; }
.ref-name { font-family: var(--serif); font-weight: 700; font-size: 14.5px; }
.ref-meta { margin-left: auto; font-size: 11px; color: var(--faint); }
.ref-item p { margin: 0; font-size: 12.5px; line-height: 1.75; color: var(--muted); }

/* 移动端 */
@media (max-width: 920px) {
  .guide-layout { grid-template-columns: minmax(0, 1fr); gap: 12px; }
  .toc { position: static; padding: 10px; min-width: 0; }
  .toc-hd { padding-bottom: 6px; }
  /* 横向滑动的章节条：需把滚动限制在自身，避免被内容撑宽导致整页横向滚动 */
  .toc-list { flex-direction: row; flex-wrap: nowrap; overflow-x: auto; gap: 6px; padding-bottom: 2px; -webkit-overflow-scrolling: touch; max-width: 100%; }
  .toc-item { flex: 0 0 auto; width: auto; padding: 6px 10px; background: var(--card-2); border: 1px solid var(--line-2); white-space: nowrap; font-size: 12.5px; }
  .toc-item.on { border-color: transparent; }
  .toc-foot { display: none; }
  .guide-body { gap: 12px; }
  .guide-sec { padding: 18px 15px 20px; scroll-margin-top: 76px; }
  .sec-h { font-size: 19px; }
  .lead { font-size: 13.5px; line-height: 1.8; margin-bottom: 12px; }
  .pillar-grid { grid-template-columns: 1fr; gap: 9px; }
  .pillar-grid.three { grid-template-columns: 1fr; }
  .pillar { flex-direction: row; flex-wrap: wrap; align-items: center; padding: 12px; }
  .pillar-ico { margin-bottom: 0; }
  .pillar h3 { flex: 1; }
  .pillar p { flex: 1 1 100%; }
  .step { padding: 12px; gap: 11px; }
  .ref-meta { margin-left: 0; width: 100%; }
  .doc-table { font-size: 12px; min-width: 460px; }
}

@media print {
  :global(.topbar), :global(.bottom-nav), :global(.toast-host) { display: none !important; }
  .page { max-width: none; padding: 0 !important; }
  .page-head .head-actions { display: none; }
  .toc { display: none; }
  .guide-layout { grid-template-columns: 1fr; }
  .guide-sec { box-shadow: none; border-color: #ccc; break-inside: avoid; padding: 16px 18px; }
  .guide-body { gap: 10px; }
}
</style>
