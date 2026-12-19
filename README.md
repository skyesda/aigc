# 墨印 · AIGC 作品标识与版权自查工具

纯前端（Vue 3 + TypeScript + Vite）实现，围绕《人工智能生成合成内容标识办法》、GB 45438-2025 与 TC260-PG-20259A，聚焦三件事：**检查图片显式 AI 标识（三态 + 证据）**、**写入并从文件字节读回隐式标识**、**登记作品素材来源并导出 CSV**。元数据解析、PaddleOCR 离线识别、写入读回、风险规则、自测报告全部本地完成；检测页单图「AI 复核」为可选辅助证据，不配置模型也完全可用。

- 在线体验：http://103.233.254.236:8125/
- 本地开发：`npm ci && npm run dev` → http://127.0.0.1:5180/

## 技术栈

| 层次 | 选型 |
| --- | --- |
| 前端框架 | Vue 3.5（`<script setup>` + TypeScript）、Vite 7 |
| 离线 OCR | `@paddleocr/paddleocr-js` 0.4.2（PP-OCRv6_tiny 检测 + 识别）+ `onnxruntime-web` 1.24.3 WASM，浏览器 Worker 内运行 |
| 元数据引擎 | 自研字节级 JPEG / PNG / WebP 容器解析与写入（零第三方图像库） |
| 可选大模型 | OpenAI 兼容 `/chat/completions`，经同源 `/api/ai/*` 代理转发 |
| 测试 | `tsx` 运行的断言式单元测试（191 项断言） |
| 部署 | 静态文件 + Nginx 反代 + systemd 常驻 Node 代理 |

## 红线声明

- **不提供任何去除标识的功能**：不删除、不篡改、不绕过他人已写入的显式标识、水印、隐式元数据或 C2PA 凭证。
- 写入模块对已有 TC260 隐式标识只做原地更新，对其他 EXIF / XMP / 文本块 / 图像数据只增不删。
- 判定只作提示与证据留档，不自动定性；允许人工改判并填写理由。
- 不做人脸识别、不做人物身份识别。
- 仓库内样例图均为程序绘制的自制素材（`public/samples/`，不含真实人物或监控画面）。

## 运行

- Windows 可双击 **启动工具.cmd**，浏览器打开 [http://127.0.0.1:5180/](http://127.0.0.1:5180/)。服务窗口保持开启，用 Ctrl+C 停止。
- 或手动执行：

```powershell
npm ci           # 安装依赖
npm run dev      # 开发服务 http://127.0.0.1:5180
npm test         # 单元测试（隐式标识引擎 + OCR 匹配/判定矩阵 + 自测报告 + 版权评估与导出）
npm run build    # 类型检查 + 生产构建到 dist/
npm run preview  # 预览构建产物 http://127.0.0.1:4173
```

- 仅把 `dist/` 静态托管到其他主机时，元数据检测、离线 OCR、写入读回、版权登记与导出均可离线使用；单图 AI 复核会提示“未配置”，需按下方配置模型代理。

## 模型配置与主题

- **右上角「模型配置」**：可填写 OpenAI 兼容接口地址（只填到 `/v1` 会自动补全 `/chat/completions`）、模型名称（含预设，可编辑）与 API Key，保存后立即生效；支持测试连接与清除配置。配置仅保存在本机浏览器 `localStorage`（键 `saig25.aiconfig.v1`），请求经本地服务 `/api/ai` 转发，不写入前端源码或构建产物。
- **浅色 / 深色主题**：右上角按钮一键切换，首次访问跟随系统偏好，手动选择后记忆在本机（键 `saig25.theme`）。

### 服务端环境变量（可选）

未在页面填写配置时，代理会回退到服务端环境变量，适合部署后开箱即用。模板见 [.env.example](.env.example) 与 [deploy/saig25.env.example](deploy/saig25.env.example)。

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `SAIG_API_KEY` | 空 | 兜底 API Key；为空时 `/api/ai` 返回“未配置” |
| `SAIG_MODEL` | `deepseek-flash` | 默认模型名，需支持图片输入才能做视觉复核 |
| `SAIG_UPSTREAM` | `https://api.deepseek.com/v1/chat/completions` | 默认上游地址（OpenAI 兼容） |
| `SAIG25_PORT` | `4225` | 本地代理监听端口 |
| `SAIG25_HOST` | `127.0.0.1` | 本地代理监听地址，生产环境不要改为 `0.0.0.0` |
| `SAIG25_ALLOWED_HOSTS` | `127.0.0.1:4225,localhost:4225` | 允许调用代理的 Host 列表，逗号分隔 |

> 变量一律不加 `VITE_` 前缀，避免被打进前端产物。真实 Key 请写入 `/etc/saig25.env`（权限 600）或本机密钥文件，不要提交到仓库。

## 接入与隐私边界

- OCR：`@paddleocr/paddleocr-js` 0.4.2（PP-OCRv6_tiny 检测 + 识别 ONNX 模型）+ `onnxruntime-web` 1.24.3 WASM，模型 tar 与 ORT WASM 全部位于 `public/ocr/`，在浏览器 Worker 内离线运行，不上传图片。
- 可选大模型：浏览器只请求同源 `/api/ai/*`，由 `vite.config.ts` 内的 `saigAiProxy` 中间件转发并串行排队。
  - `POST /api/ai/status`：可携带本机模型配置，返回是否已配置、模型名与接口地址。
  - `POST /api/ai/test`：发送一条极短消息验证接口与密钥是否可用。
  - `POST /api/ai/vision-label`：单张图片 data URL 视觉复核显式标识（仅检测页单图「AI 复核」触发）。
- 台账保存在浏览器 `localStorage`（`saig25.ledger.v1`），检测缓存键 `saig25.detectcache.v4`（最多 200 条，按文件 SHA-256 命中），不上传服务器。

## 目录结构

```
aigc/
├─ index.html                 入口（zh-CN、viewport-fit=cover）
├─ vite.config.ts             Vue 插件 + /api/ai 本地代理（dev 与 preview 均启用）
├─ .env.example               大模型环境变量模板
├─ .editorconfig / .prettierrc.json / .prettierignore
├─ 启动工具.cmd               Windows 一键启动脚本
├─ public/
│  ├─ ocr/                    PaddleOCR 模型 tar + ONNX Runtime WASM（离线）
│  └─ samples/                8 张自制样例图（显式+隐式齐全、仅显式、仅隐式、EXIF 备选、无标识、干扰文字、小字号不合规、AIGC+Label=2）
├─ src/
│  ├─ App.vue                 顶栏导航（桌面）/ 底部 Tab（手机）+ 状态胶囊 + 模型配置弹窗 + 主题切换 + Toast
│  ├─ styles.css              纸墨朱砂设计系统、深色主题变量与双端断点（920px）
│  ├─ components/             Icon.vue（内联 SVG）、CheckDetail.vue（检测详情抽屉）
│  ├─ views/                  CheckView / WriteView / LedgerView / GuideView
│  └─ lib/
│     ├─ bytes.ts             SHA-256、字节工具
│     ├─ aigcTypes.ts         字段定义、校验、内层/外层 JSON、防篡改哈希基串
│     ├─ aigcContainers.ts    JPEG / PNG / WebP 容器解析（EXIF、XMP、iTXt/tEXt、VP8X、C2PA）
│     ├─ aigcParse.ts         TC260 标识提取与备选方案识别
│     ├─ aigcWrite.ts         只增不删写入、原地更新、S256 完整性、读回校验
│     ├─ ocr.ts               PaddleOCR 本地推理（PP-OCRv6_tiny 检测+识别）+ 墨迹字高校准 + 易混淆字归一
│     ├─ detect.ts            三态判定 + 证据链、判定表 CSV、8 样张自测对照与报告
│     ├─ llm.ts               同源 /api/ai 通信封装
│     ├─ aiConfig.ts          本机模型配置（localStorage）
│     ├─ theme.ts             浅色 / 深色主题切换与持久化
│     ├─ copyright.ts         来源类型、风险评估、登记表 CSV、示例台账
│     ├─ store.ts             台账与检测缓存持久化
│     ├─ ui.ts / nav.ts / aiState.ts
├─ tests/
│  ├─ meta.test.ts            单元测试（隐式标识引擎 + OCR 匹配/判定矩阵 + 自测报告 + 版权评估与导出 + SHA-256 兜底）
│  └─ fixtures/               写入/保留/读取测试夹具
└─ deploy/
   ├─ server.mjs              生产环境 AI 代理（Node 原生 http，仅监听 127.0.0.1）
   ├─ saig25.service          systemd 单元（EnvironmentFile=/etc/saig25.env）
   ├─ saig25.env.example      服务端环境变量模板（脱敏）
   └─ nginx-saig25.conf       Nginx 站点配置（静态托管 + /api/ai/ 反代）
```

## 功能说明

### 1. 显式标识检测

- 元数据解析（离线）：按魔数识别 JPEG / PNG / WebP，提取 EXIF、XMP、PNG 文本块、WebP RIFF 块、C2PA 标记与尾部数据，识别 TC260 与备选方案隐式标识并做完整性校验。
- 离线 OCR：`@paddleocr/paddleocr-js` 在浏览器 Worker 中运行 PP-OCRv6_tiny（DB 文本检测 + CRNN 文本识别 ONNX 模型），全图一次检出所有文字行；行框内按像素墨迹带校准真实字高，避免检测框留白造成虚高；对 `AI→Al` 等 OCR 易混淆结果做归一化后再匹配关键词。
- 三态结论 + 证据：`含合规显式标识` / `含不合规显式标识` / `未检出具标识`，并单独标注隐式标识有无；每条结论附文字、位置（四角/四边/中央）、实测字高比例、置信度与规则判定。标识词需表达完整（“人工智能生成合成 / AI生成 / AIGC”等）且位于边角、字高 ≥ 最短边 5%；普通标题（如“AI 技术培训周”）与平台水印（如“即梦AI”）不判为显式标识。
- 人工改判与理由：详情抽屉可“确认含显式标识 / 确认不含”并填写改判理由，改判与理由进入证据链、判定表 CSV 与本地缓存。
- 8 张样张自测：点击「载入示例样张」自动运行离线 OCR，逐张对照期望结论与实际结论（显式三态 + 隐式有无），显示通过数、OCR 耗时，可导出可复现自测报告 CSV。
- 可选单图 AI 视觉复核：返回 `hasExplicitLabel / labelText / position / heightRatio / clear / reason`，与 OCR 证据并列展示；不依赖其作核心判定。

### 2. 隐式标识写入与读回

- 支持 JPEG / PNG / WebP，按 TC260 通用方案写入 XMP：
  - 命名空间 `xmlns:TC260="http://www.tc260.org.cn/ns/AIGC/1.0/"`，属性值为**内层 JSON**（不含外层 `"AIGC"` 包装）。
  - JPEG：APP1 XMP 段；PNG：`iTXt` 块（`XML:com.adobe.xmp`，压缩块解压合并后重建）；WebP：`XMP ` 块并在 `VP8X` 置位 0x04。
  - 已有其他 XMP 属性、EXIF、ICC、文本块、图像数据全部保留；重复写入原地更新，仅保留一份隐式标识。
- 字段：`Label`（1/2/3）、`ContentProducer`、`ProduceID`、`ReservedCode1`、`ContentPropagator`、`PropagateID`、`ReservedCode2`；字符约束为不含空格、反斜杠与中文的可打印 ASCII。
- 防篡改：默认 `ReservedCode1 = "S256:" + SHA-256(内层字段置空 ReservedCode1/2 后序列化) 前 40 位十六进制`；写入/检测时复算比对。
- 读回校验：写入后重新解析输出文件字节，逐字段比对期望值，校验完整性、标识唯一性与前后元数据保留情况（EXIF / 其他标识 / C2PA / 尺寸）；下载后的文件可回检测页独立复验。

### 3. 版权登记与导出

- 每件作品登记：名称、类型、作者、日期、工具/模型、来源类型（自有、AI 生成、CC0、CC BY、CC BY-SA、CC BY-NC、CC BY-ND、图库、书面授权、来源不明等）、来源说明、许可协议、肖像授权、第三方作品/商标、显式/隐式标识情况、隐式编号、备注。
- 本地规则评估：高/中/低风险及逐条核查结论、整改建议；新增/编辑弹窗底部实时显示当前评估。
- 导出：素材来源登记表 CSV（UTF-8 BOM，19 列），可直接用 Excel / WPS 打开归档。
- 内置 4 条示例台账，覆盖高 / 中 / 低风险场景。

### 4. 使用说明

- 工具内「使用说明」页：定位与红线、快速上手、规范字段表、检测与写入原理、自查规则、开源参考、隐私与模型说明、双端适配说明；支持打印/存为 PDF。

## 开源项目与标准参考

- 《人工智能生成合成内容标识办法》、GB 45438-2025《网络安全技术 人工智能生成合成内容标识方法》、TC260-PG-20259A 实践指南。
- UniMark（arXiv:2512.12324）：显式/隐式标识分类与评测场景参考。
- npm `aigc-metadata`：XMP / EXIF 字段组织与备选方案思路参考（未直接依赖）。
- c2pa-js / c2pa-web：内容凭据、哈希防篡改与保留原始数据思路参考；本工具仅识别并保留 C2PA 标记。
- PaddleOCR / `@paddleocr/paddleocr-js`（Apache-2.0）与 ONNX Runtime Web（MIT）：直接使用，离线 OCR（PP-OCRv6_tiny 检测 + 识别模型）。
- exifr / piexifjs：容器解析边界参考；本工具采用自研字节级容器实现以精确控制保留策略。

## 双端适配

断点 920px：桌面端顶部胶囊导航 + 两列卡片 + 右侧 500px 详情抽屉 + 居中双列弹窗；手机端固定底部 Tab 栏 + 单列卡片 + 全屏抽屉 + 底部弹出圆角表单 + 说明页目录变横向滑动章节条 + 输入框 16px 防 iOS 聚焦放大 + Toast 移至底部导航上方。浅色与深色主题在两端的各视图均可读。

## 部署（Linux + Nginx + systemd）

**1. 构建并上传静态产物**

```bash
npm ci && npm run build
rsync -a --delete dist/ root@<服务器IP>:/opt/saig25/dist/
```

**2. 安装服务端代理与站点配置**

```bash
install -d -o www-data -g www-data /opt/saig25/dist
install -m 600 deploy/saig25.env.example /etc/saig25.env      # 填入真实 Key 与允许的 Host
install -m 644 deploy/server.mjs /opt/saig25/deploy/server.mjs
install -m 644 deploy/saig25.service /etc/systemd/system/saig25.service
install -m 644 deploy/nginx-saig25.conf /etc/nginx/sites-available/saig25
ln -sf /etc/nginx/sites-available/saig25 /etc/nginx/sites-enabled/saig25
systemctl daemon-reload && systemctl enable --now saig25
nginx -t && systemctl reload nginx
```

**3. 验证**

```bash
curl -s -X POST -H 'Content-Type: application/json' -d '{}' http://127.0.0.1:8125/api/ai/status
# {"ok":true,"configured":true,"model":"deepseek-flash",...}
```

部署要点：

- 需放行 `8125` 端口（云厂商安全组 + 主机防火墙，如 `iptables -I INPUT -p tcp --dport 8125 -j ACCEPT`）。
- `/api/ai/` 由 Nginx 同源反代到 `127.0.0.1:4225`，代理进程不对外暴露，Key 只留在服务端内存。
- `.mjs`（OCR 的 ORT 后端）必须返回 `text/javascript`，否则浏览器会拒绝作为 ES 模块加载并导致 OCR 不可用；`deploy/nginx-saig25.conf` 已包含该规则。`.wasm` 应为 `application/wasm`。
- 通过 HTTP（非 localhost）访问时浏览器没有 `crypto.subtle`，`src/lib/bytes.ts` 内置纯 JS SHA-256 兜底，保证元数据校验与写入读回正常工作。

## 测试与质量

```bash
npm test                # 191 项断言
npx vue-tsc --noEmit    # 类型检查
npm run build           # 生产构建
```

覆盖范围：JPEG / PNG / WebP 容器解析与元数据保留、XMP 原地更新与标识唯一性、`S256:` 完整性校验、OCR 关键词匹配与三态判定矩阵、判定表 CSV、8 样张自测报告、版权风险评估与 19 列登记表 CSV、SHA-256 纯 JS 兜底标准向量。