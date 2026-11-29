# Issue #34 开发与验收

基线为主线 `7b207bb`。验收使用 Issue 固定的 `8a4fd08` 输入，共 5 组、10 份虚构英文 PDF、48 页。这里的来源回放、浏览器流程和耗时各自有独立记录。[Issue #34](https://github.com/wlvh/policy-compare/issues/34) · [固定样本](https://github.com/wlvh/policy-compare/tree/8a4fd08d9c1ef47cf3516d378d99889875b50b23/tests/fixtures/review-readability)

## 结果

### 2026 年 11 月 29 日独立复核后的本地修正

本轮从 `83f8e3a` 复现四类问题，在产品提交 `dbc5a37` 重新验收。重复名称用例按评审描述另行生成两份单页 PDF，包含交换顺序的 North 和 South 小节，以及修订版中分别拆成两行的同一名称。固定 A–E 输入和预期继续独立使用。[新增 PDF 和生成器](../../tests/fixtures/reflow-scope) · [逐项结果、构建指纹和浏览器截图索引](review-followup/results.json)

| 用例 | 修复后的实测 |
|---|---|
| 拆行的重复名称 | MuPDF、PDF.js 正反两个方向均通过。该 PDF 对保留一组候选，双方各两个名称位置，修订侧共四行。名称不再产生错误滚动锚点。另有可用的相邻独立原文作证时，匹配检查其所属范围。 |
| 局部词序评分 | 两个 9×9 的局部编辑和其余评分共需要 226。默认预算下两项编辑均保留，统计为 226。把总额度降至 100，实际计 97，已完成的编辑保留，未完成范围带两侧原文。另将候选数限制为 1，只执行了一次 81 的评分。 |
| 精细比较未完成的空白卡 | 14,020 和 14,022 字符的两段原文经实际核心及 React 组件处理。原提交生成 148,095 字符说明。修复后说明为 112 字符，能查看双方完整原文。 |
| 高亮借用错误来源 | 原始 D 金额编辑通过。把第 6 页 North 金额的编辑位置换为第 2 页限额中的相同字符，MuPDF 的 75 个来源和 PDF.js 的 70 个来源仍均可解析，但两引擎的 D-E07 验收均判失败。实际浏览器另检查 North/South 的双方高亮都在第 6 页各自金额框内。 |

509 项单元与契约测试、7 个核心最小输入、原有 10 个验收器故障自测、2 个原生 Rust 测试和 64 组冻结对照通过。两引擎各通过 32 组规则样本。完整本地浏览器套件中，MuPDF 68 项通过、3 项跳过，PDF.js 67 项通过、4 项跳过。两套 `linux/arm64` 镜像均通过实际浏览器验收。1280×720 与 1366×768 的三个阅读区最低可见高度分别为 334.6 和 382.6 CSS px，返回后列表均从 18 恢复到 18 CSS px。

本轮耗时基准为修复前的 `83f8e3a`。在同一台机器上使用相同 PDF、适配器和默认预算，每版预热一次，随后交替运行各五次。MuPDF 复杂 30 页总耗时中位数为 1.284 → 1.183 秒，100 页容量样本为 7.500 → 7.431 秒。PDF.js 复杂 30 页为 2.038 → 2.034 秒。三组输入的差异、未决、覆盖、同步定位和状态逐组相同。计时范围为 Node 中的提取、核心比较及结果读回。现场业务文档和 PDF.js 的三个边界空白对照继续按原范围标为未评价。[MuPDF 本轮逐次测量](review-followup/performance-mupdf.json) · [PDF.js 本轮逐次测量](review-followup/performance-pdfjs.json)

### 首轮固定样本验收

| 输入 | 发现及分类 | 对应与来源 | 实际呈现 |
| --- | --- | --- | --- |
| A 空白与换行 | MuPDF PASS，两个边界空白和一个换行均为纯空白。PDF.js 的换行 PASS，编码边界空白未提取，A-F01、A-F02 为 NOT_EVALUATED。 | PASS，空白行未形成匹配记录或同步定位锚点。四次自比均导出零差异，并保留各引擎的原始提取记录。 | 两引擎 PASS，四次界面审阅项均为零。打开实际纯空白卡可读到变化说明并定位双侧邻近文字。 |
| B 重复公司名 | 两引擎 PASS，分别显示两个前置句子的编辑。 | PASS，公司名两侧各保留两处，作为一组候选。公司名之间的个体对应仍未确定。 | 两引擎 PASS，显示中性候选及来源页，查看来源后可返回已选句子。 |
| C 地址改版 | 两引擎 PASS，两家公司各四个新标签分别有来源。 | PASS，共享城市与国家仍落在各自公司的地址区。街道、邮编及正文控件独立核对。 | 两引擎 PASS，两家公司新增的街道标签以改动显示，可定位实页。共享城市的两份字段来源都在导出中。 |
| D 混合变化 | 两引擎 PASS，日期、限额、`not`、句子增删、6→7 次、两行金额互换均检出。PDF.js 未提取 D-C03 的末尾空格，记 NOT_EVALUATED。 | PASS，North 和 South 的金额分别落在各自的原行、原列，合计不变没有掩盖单行编辑。两侧各六页图片范围继续保留。 | 两引擎 PASS，双侧真实金额高亮、6→7 次数入口和 12 个图片覆盖范围均已实测。 |
| E 跨栏编号 | 两引擎 PASS，`DOC-0042 → DOC-0043`。 | PASS，变动操作及来源限定于编号，远处 `812` 保持原样。 | 两引擎 PASS，画面只给变动的数字着色。 |

[MuPDF 逐项结果](acceptance-mupdf.json) · [PDF.js 逐项结果](acceptance-pdfjs.json) · [MuPDF 对比回放](current-mupdf.json) · [PDF.js 对比回放](current-pdfjs.json)

## 可复现的审阅流程

在正常上传入口打开审阅流程样本，金额来自 PDF 原文。候选、覆盖、表格和次数记录只由浏览器测试注入，直接使用被测浏览器从测试 PDF 提取的原文和位置。每次实际点击来源，返回时验证相同卡片 ID、相同的 `Text changes` 筛选、相同滚动位置及双方金额的独立坐标。界面导出与原比较记录逐项核对。PDF.js 渲染时可补充更精确的文字位置，测试单独核对原始来源仍在。

| 视口 | 引擎 | 最窄阶段三个阅读区最低可见高度 | 返回前后列表滚动 |
| --- | --- | ---: | ---: |
| 1366 × 768 | MuPDF / PDF.js | 382.6 CSS px | 18 → 18 CSS px |
| 1280 × 720 | MuPDF / PDF.js | 334.6 CSS px | 18 → 18 CSS px |

两个窗口均为 100% 缩放，页面横向溢出为 0。默认、访问候选、访问次数、返回金额卡分别存图，并记录其间各阶段几何数据。

- 1280 × 720 MuPDF [候选](screenshots/mupdf/1280x720/02-candidate.png) · [返回金额卡](screenshots/mupdf/1280x720/04-return.png) · [状态](screenshots/mupdf/1280x720/review-state.json)
- 1366 × 768 MuPDF [候选](screenshots/mupdf/1366x768/02-candidate.png) · [返回金额卡](screenshots/mupdf/1366x768/04-return.png) · [状态](screenshots/mupdf/1366x768/review-state.json)
- 1280 × 720 PDF.js [候选](screenshots/pdfjs/1280x720/02-candidate.png) · [返回金额卡](screenshots/pdfjs/1280x720/04-return.png) · [状态](screenshots/pdfjs/1280x720/review-state.json)
- 1366 × 768 PDF.js [候选](screenshots/pdfjs/1366x768/02-candidate.png) · [返回金额卡](screenshots/pdfjs/1366x768/04-return.png) · [状态](screenshots/pdfjs/1366x768/review-state.json)

## 回归与复现

- PASS。31 个测试文件、502 项单元与契约测试。7 个核心最小反例及 10 个验收器故障自测通过。人为隐藏错误空白记录、删除来源和重复使用同一来源均会触发失败。来源存在但个体对应缺少独立依据时记为 NOT_EVALUATED。[核心快照](core.json) · [验收器故障自测](checker-self-test.json)
- PASS。两引擎各自跑完 32 组既有 PDF 规则样本、PDF 提取机制和审阅回归脚本。MuPDF 原有 30 页入门、30 页复杂输入都保留独立来源，达到 20,000 候选上限时已完成范围的编辑仍可审阅。[MuPDF PDF 检查](pdf-checks-mupdf.json) · [PDF.js PDF 检查](pdf-checks-pdfjs.json)
- PASS。每套引擎各 9 个 Issue 专项浏览器用例，包含固定组合流程和未注入结果的 A–E 实际 PDF。[MuPDF 主流程](browser-focused-mupdf.json) · [PDF.js 主流程](browser-focused-pdfjs.json) · [MuPDF C、D](browser-real-cd-mupdf.json) · [PDF.js C、D](browser-real-cd-pdfjs.json)

```sh
scripts/pnpm-local.sh verify:core
scripts/pnpm-local.sh exec tsx scripts/pdf-check.ts mupdf
scripts/pnpm-local.sh exec tsx scripts/pdf-check.ts pdfjs
scripts/pnpm-local.sh build:mupdf
scripts/pnpm-local.sh build:pdfjs
POLICY_BROWSER_CHANNEL=bundled scripts/pnpm-local.sh test:browser:mupdf tests/browser/review-flow.spec.ts
POLICY_BROWSER_CHANNEL=bundled scripts/pnpm-local.sh test:browser:pdfjs tests/browser/review-flow.spec.ts
```

现场业务 PDF、原始 JSON 及每张照片的对应范围未随 Issue 提供，现场逐条归属为 NOT_EVALUATED。PDF.js 原始提取缺失的边界空格保留为该引擎的已知缺口。

浏览器全套串行运行。MuPDF 为 66 项通过、3 项仅适用 PDF.js 的用例跳过，随后两项 C、D 实际 PDF 补充测试通过。PDF.js 为 66 项首次通过、1 项在选择文件时超时后重跑通过、4 项按 MuPDF 原文行校准的长文档用例跳过。PDF.js 另做了其 30 页性能回放。[MuPDF 全量记录](browser-suite-mupdf.json) · [PDF.js 全量记录](browser-suite-pdfjs.json)

## 性能

同一台 Apple M4 Max，Node.js 24.22.3，固定输入及默认预算。基线为 PR #30 final head 的 WASM，MuPDF 提取及核心源文件与 Issue 指定的主线一致。PDF.js 的后续主线改动位于页面渲染，测量范围是提取与比较。两版均预热一次，再交替执行各五次。匹配与差异计算的计时也包含将提取结果送进 WASM 和读回结果的时间。表中为中位数，单位为秒。

| 引擎与输入 | 双侧提取 | 匹配与差异计算 | 总耗时 |
| --- | ---: | ---: | ---: |
| MuPDF 30 页入门 | 0.256 → 0.272 | 1.536 → 1.411 | 1.798 → 1.701 |
| MuPDF 30 页复杂 | 0.218 → 0.240 | 1.280 → 1.465 | 1.490 → 1.661 |
| MuPDF 100 页容量 | 1.072 → 1.011 | 11.669 → 10.256 | 12.569 → 11.599 |
| PDF.js 30 页入门 | 0.203 → 0.196 | 2.267 → 2.056 | 2.470 → 2.239 |
| PDF.js 30 页复杂 | 0.302 → 0.228 | 2.597 → 2.773 | 2.899 → 3.015 |

复杂 30 页两引擎的总耗时中位数分别增加 0.171 秒和 0.116 秒。MuPDF 的差异记录为 17 → 18，多保留一项换行，候选计数为 0 → 0。PDF.js 的差异记录为 14 → 18，候选计数为 9 → 0。单次测量跨度有重叠，目前无法把时差归因到某一步。MuPDF 100 页测得一轮提取约 131 秒，保留在原始记录里。两引擎的稳定尾部耗时仍为 NOT_EVALUATED。浏览器独立回归核对原有取消与处理超时，匹配预算保持原值。[MuPDF 原始耗时](performance-mupdf.json) · [PDF.js 原始耗时](performance-pdfjs.json)

浏览器和规则测试退出后，单独重复 MuPDF 两组耗时。复杂 30 页总耗时中位数为 1.229 → 1.217 秒，100 页为 9.158 → 9.705 秒。100 页的最慢提取为 1.195 → 1.077 秒，首轮 131 秒的提取现象在五次复测中没有再出现。100 页隔离复测的中位数增加约 6%，结果均为两条差异，候选评分次数均为零。两个批次的时间方向有变化，保留全部试次供复核。[MuPDF 隔离复测](performance-mupdf-isolated.json)

PDF.js 的三项空白缺口均由实际提取记录确认。故意清除已提取且已检出的 A-F01 空白标记后，验收器返回 FAIL。该对照约束验收器只能把真实提取缺口记为 NOT_EVALUATED。
