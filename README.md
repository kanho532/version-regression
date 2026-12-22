# 版本回归测试工作台

毕业设计《面向软件版本演化的代码变更分析与测试管理系统设计与实现》的实现。输入两个 Git 提交和一份用例目录，输出文件差异、Java 类变化、各版本的依赖路径、推荐用例与映射缺口。Playwright 验证脚本从固定提交编译订单应用，在真实浏览器里执行推荐的结算用例并留存证据。

## 陌生项目与 AI 测试计划

**按需查询的 JUnit Agent** 位于「JUnit 回归」第 3 步。直接填写问题描述，Agent 可查询类依赖、调用图及生产源码，编写完整 Java 文件，经审核后以 Maven 在两个版本运行，按编译诊断或覆盖缺口改进。参见[使用指南、权限边界与 Defects4J 四题盲测](JUNIT_AGENT.md)。

**AI 直接编写 JUnit 方法** 可在版本分析后从第 4 步启用。第 6 步支持授权反馈双侧 javac 诊断，第 7 步能按实测变更分支缺口追加测试、比较每轮增量。参见[工作台指南与两项真实历史缺陷验收](JUNIT_AUTHOR.md)。

**变更驱动的 JUnit** 已将双版本类依赖、方法调用路径与集成排序接到工作台。从「JUnit 回归」分析版本，选择入口，在第 4 步「AI 输入范围」可选择 4、8、16 KiB 的源码上下文。默认仅发送基础字段。第 7 步单独展示 JaCoCo 实测变更行。详见[操作、边界与两项独立验收](JUNIT_GRAPH.md)。

点击顶部 **JUnit 回归**，选择项目和两个版本，分析变更并匹配已有测试。用表单配置嵌套对象、Spring 依赖、Mock 行为和预期规则，无需手写 JSON。可授权 AI 生成或在本地生成。审阅源码和风险后，一键编译、修复并执行，核对 JaCoCo 覆盖变化和失败原因，审核入库后可在下一版本沿用。

首次使用请运行 `npm run junit:setup` 校验依赖，参见[八步操作指南](JUNIT_LIFECYCLE.md)、[独立浏览器验收](JUNIT_WORKBENCH.md)、[高级规格](BUSINESS_JUNIT.md)和[历史冻结验收](JUNIT_LIFECYCLE_RESULTS.md)。

Java 项目可通过 [JUnit 生成与双版本回归](JUNIT_AI.md) 接入。模型撰写受限的 Jupiter 测试方法，独立需求给出预期。命令行可检查嵌套分支、补测、导出源码、核对两版结果并在修复版本复用。参见[独立验收协议](JUNIT_HOLDOUT.md)及[实测记录](JUNIT_RESULTS.md)。

模型生成结构化场景，程序按独立规则或接口契约补全断言。新建双版本 HTTP 或页面计划时，可在本机[按两版分支条件补测](AI_TEST_PLANNING.md#按两版分支条件补测)，单独审核新增的输入。执行后可在“AI 测试档案”[下载可运行的测试源码](AI_TEST_PLANNING.md#导出可运行测试代码)，使用 Node.js 自带的测试运行器执行 HTTP 或 Playwright 用例。只通过契约检查时，业务数值仍需另行核对。

工作台的 DeepSeek 选项和命令行 `--deepseek` 使用 [DeepSeek V4.1 Flash](AI_TEST_PLANNING.md#deepseek-v41-flash-入口)，通过官方别名 `deepseek-flash` 跟随最新版本。已有密钥可继续使用。首次实验按生成时的 V4 Pro 记录回放。

运行 `npm run project:add -- 项目编号 本机仓库目录` 登记项目，再用 `npm run present` 打开工作台。在“AI 测试档案”选择“检查项目入口”，指定两个提交，查看契约、页面、源码和现有测试的变化及缺口。对应 MCP 工具为 `inspect_project_pair`。详见[首次接入](AI_TEST_PLANNING.md#首次接入检查项目入口)。

没有用例目录时，可从本地 Git 中的 OpenAPI 3 JSON 契约生成新测试。模型 API 负责设计输入与风险场景，系统按契约检查计划并在确认后请求本机测试服务。扫描后，若两端契约一致且存在候选 .mjs 服务，在契约卡片点击“带入接口回归”可预览模型输入、提交候选、修订清单并执行。MCP 客户端可提交本地草稿，使用工作台单次授权运行。已有稳定记录可[复用至下一版本](AI_TEST_PLANNING.md#接口用例复用与修复确认)，复核旧目标与新基线的观察是否一致。详见[接口工作台与 MCP](AI_TEST_PLANNING.md#从工作台与-mcp-发起接口回归)。普通端口模式只检查响应。对于有共同契约和独立 Node.js 入口的可信仓库，支持[可核对的 HTTP 双版本回归](AI_TEST_PLANNING.md#从-git-启动可核对的-http-双版本测试)。支持范围及配置见[陌生项目测试设计与操作指南](AI_TEST_PLANNING.md)。

工作台、CLI 与 MCP 可导出当前项目的[候选计划 JSON Schema](AI_TEST_PLANNING.md#给外部-agent-的候选规范)。用 `check` 进行本地预检，可在调用模型和启动测试前识别错误字段、越界输入、重复请求及未覆盖的操作。

运行 `npm run report:plan -- ../AI-plan-example.html` 导出单条测试的离线讲解，包含模型原稿、项目的 JSON Schema、程序补全的清单、前后两种断言和双版本观察。可直接下载三个 JSON 文件做演示。使用新的文件名以保留旧报告。导出和 `npm run test:plan-report` 均不调用模型。

[两个无 OpenAPI 项目的首次评测](HOLDOUT.md)记录真实 DeepSeek V4 Pro 首稿、独立断言、六个注入故障及一次漏检。运行 `npm run test:holdout` 可从归档复算结果。

[停车场接口与博物馆页面对照](BUSINESS_STUDY.md)用真实模型、合成业务仓库和六个注入故障比较规则、模型与补测。用 `npm run test:business` 核对 285 次观察及截图。

运行 `npm run report:business -- ../AI-regression-study.html` 导出独立 HTML。使用新的文件名，导出不会覆盖旧文件。断网打开后可切换策略、查看漏检输入和截图。工作台“AI 测试档案”和只读演示也有入口。MCP 工具 `inspect_business_study` 可传入 P1 至 P3 或 M1 至 M3 作为 fault，只读取内置实验，不会启动测试或模型。

### 在工作台发起双版本页面回归

用 `npm run project:add -- 项目编号 本机仓库目录` 登记可信的 Git 仓库后，运行 `npm run present`。打开“AI 测试档案”，选择“新建页面回归”。选定基线、目标和独立 HTML 路径，识别数字表单，填写独立业务规则，核对发送范围，再选择本地 JSON 候选或 DeepSeek 生成计划。审核通过后可以直接执行和查看复测截图。适用范围见[页面回归操作说明](AI_TEST_PLANNING.md#工作台发起页面测试)。

## 安装与运行

需要 JDK 21 或更新版本、Maven 3.9、Git 和 Node.js 20 或更新版本。请让 `JAVA_HOME` 指向 JDK，或确保 `java` 与 `javac` 都来自同一个 JDK。

```powershell
mvn -B package
npm ci
npx playwright install chromium
npm run demo:analyze
npm run demo:browser
```

Windows 若已经安装 Microsoft Edge，可用 `$env:PLAYWRIGHT_CHANNEL = 'msedge'` 后执行 `npm run demo:browser`。此时使用 Edge 的 Chromium 引擎，浏览器实际版本写入结果。

## 单文件离线答辩

在已安装依赖的开发机运行 `npm run export:demo -- ../version-regression.html`，或在只读演示页点击「下载单文件交互演示」。命令行只创建新文件。将生成的 HTML 复制到答辩电脑，用支持 JavaScript 的现代浏览器直接打开。无需安装 Node.js、Java 或启动本地服务。

- 「真实缺陷回放」可查看 LANG-1852 的四组交叉验证，切换测试来源，核对六个失败转通过的方法。
- 「类集成排序」可对照 Commons Lang 和 Gson 的成本变化，并按环编号检查依赖方向。
- 两页都能在断网时下载完整静态报告。上游 GitHub 链接需要网络。演示仅嵌入仓库内置样本，不包含本机运行历史、项目登记和个人目录。

导出阶段会检查实验记录并重算排序成本。打开文件仅展示已保存的结果。运行 `npm run test:replay-ui` 可验证下载、断网打开、交互和报告内容一致性。

## 答辩启动

完成安装后运行 `npm run present`。通过八项检查后，终端会打印工作台地址。默认只在本机 127.0.0.1 的 4173 端口监听，也可以设置 PORT。若端口已占用，工作台改用系统分配的空闲端口，原服务保持运行。以终端输出的实际地址为准，按 Ctrl+C 停止服务。

- `npm run present -- --check` 仅检查环境，完成后退出。
- `npm run present -- --reports` 检查两份内置报告后启动独立的只读演示页。默认打开真实缺陷回放，点击「类集成排序」或在地址后加 #ordering 切换到排序实验。两页都支持下载完整 HTML。此模式无需 Java、Maven 或 Playwright 浏览器，仍需 Node.js 及项目依赖。只读服务不提供登记项目、运行历史、计划和写入接口。要执行测试，请退出后运行 npm run present。
- `npm run test:present` 在回环地址临时占用一个端口，核对自动切换、原服务和两个实验接口。

启动器只为当前进程及其子进程设置环境。优先保留显式 JAVA_HOME 和 PLAYWRIGHT_CHANNEL。未设置 JAVA_HOME 时尝试从 PATH 中的 javac 定位 JDK。PATH 缺少 Maven 时尝试项目内 .local/tools/apache-maven-3.9.11/bin。Windows 未安装 Playwright 默认 Chromium 且发现 Edge 时使用 msedge。启动器不会下载依赖或修改系统配置。

## 答辩前环境自检

完成依赖安装和 Java 打包后运行 npm run doctor。自检依次核对 Node.js、两份内置离线报告、Git、Java 与编译器主版本、Maven、订单示例的真实双版本推荐、临时工作台接口以及 Playwright 离线渲染。检查失败时打印修复建议，继续检查其他项目并最终返回退出码 1。自检在 .local/fixtures 生成独立的订单示例仓库，不改动已登记项目，不安装依赖。

只需核对离线报告生成能力时运行 npm run doctor -- --offline，该模式只要求 Node.js 和已安装的项目依赖。读取已经导出的 HTML 文件仅需浏览器。自动化可使用 node scripts/doctor.mjs --json，检查 profile、ok 和 checks。完整自检验证的是环境和示例流程，未执行用户项目构建，也不保证默认工作台端口未被占用。

Windows 本机若已在 .local/tools 解压 Maven 3.9.11、设置 JAVA_HOME 并安装 Edge，可以在当前 PowerShell 会话执行以下命令。其他环境请使用实际安装路径。

```powershell
$env:Path = "$PWD/.local/tools/apache-maven-3.9.11/bin;$env:JAVA_HOME/bin;$env:Path"
$env:PLAYWRIGHT_CHANNEL = 'msedge'
npm run doctor
```

运行 npm run test:doctor 还会在子进程内模拟 JDK 缺失，检查离线模式、退出码和故障隔离。该测试要求正常环境先通过完整自检。

## 分析其他本地版本

```powershell
$repo = node scripts/create-fixture.mjs
java -jar target/version-regression.jar $repo baseline defect fixtures/catalog.json 3
```

参数依次为仓库目录、基线、目标、用例目录、可选的传播层数和模块目录。前两项版本会解析为完整 SHA。每次分析一个模块，默认读取仓库根目录下的 `src/main/java/`，类标识使用全限定名。用例目录的每项须有唯一 `id`、`title`、正整数 `revision` 和非空的 `types`。报告中的行区间为一基编号、尾端不包含。

每个版本独立提取项目内类型与调用依赖。证据路径沿“使用者 → 被依赖类”展示，标注 `BASE` 或 `TARGET`。未解析符号、源码读取或语法问题、范围外的文件变化均进入诊断。接口分派依赖运行时配置时，需要后续扩展来缩小候选范围。当前浏览器运行入口只构建和执行本仓库的演示样例。

## 验证与结果

- `demo:analyze` 检查两端 SHA、两级影响路径、深度限制、被删除类的旧路径，以及工作区的未提交变化是否被排除。报告写到 `.local/fixtures/`。
- `demo:browser` 比较基线和缺陷提交，将同一用例集合用于对照运行。在本地独立启动 Java 进程并读取构建 SHA。结算页和订单详情接口分别核对业务金额。普通订单提供正常对照。
- 浏览器脚本要求 `baseline` 和 `fixed` 得到 0.09 元，`defect` 两个独立运行均观察到 0.10 元，库存用例不进入推荐范围。舍入缺陷由项目主动构造，运行结果体现浏览器的实际观察。
- 每次执行生成一个 `.local/runs/checkout-*/` 目录。包含推荐清单 `plan.json`、各版本 `run.json`、逐用例结果、截图和 Playwright 轨迹。可用 `npx playwright show-trace` 打开单条 `trace.zip`。

## 项目目录

| 路径 | 职责 |
| --- | --- |
| `src/main/java` | JGit 双提交比较、JavaParser 快照、反向依赖传播、用例推荐 |
| `fixtures/order-app` | 可构造出基线、缺陷、修复、旧类替换四个提交的订单应用 |
| `fixtures/catalog.json` | 业务用例与 Java 类型的关联 |
| `scripts` | 创建样例、分析验收、浏览器执行和证据归档 |

之后按总体设计接入计划冻结与结果管理，再提供工作台和 Agent MCP 工具。原型中的 JSON 报告可作为这两个入口共用的数据合同。

## 生成与确认测试计划

在项目根目录运行以下 PowerShell 命令。计划快照保存在 `.local/plans`，每个 ID 是快照内容的 SHA-256 摘要。

```powershell
$repo = node scripts/create-fixture.mjs
$draft = node scripts/plan-cli.mjs draft $repo baseline defect | ConvertFrom-Json
$draft.items | Select-Object caseId,title,recommended
$plan = node scripts/plan-cli.mjs confirm $draft.planId | ConvertFrom-Json
node scripts/plan-cli.mjs show $plan.planId
npm run test:plans
```

在 confirm 命令末尾加上调整文件路径即可补选或移除。文件内容示例为 `[{"caseId":"TC-STOCK","selected":true,"reason":"本轮同时复核库存"}]`。每次确认保留原始推荐、用例修订和选择理由，重复确认同一内容返回相同 ID。

## 回查运行记录

执行 `node scripts/history-cli.mjs` 按时间倒序查看结果。可追加计划 ID 和完整提交 SHA，按提交单独查询时使用 `node scripts/history-cli.mjs - <SHA>`。运行角色 TARGET、BASE、COMPARISON 分别代表计划目标、基线和其他对照版本。早期缺少计划 ID 的记录保留为 LEGACY。

每次运行按用例编号与修订对账。重复或未匹配的结果放在 unmatched，计划中缺失的结果计入 MISSING。整体状态按执行错误、业务失败、不完整、全部通过的优先级汇总，明细保留各项计数。文件损坏或缺少计划时输出 warnings 并返回非零退出码。

## Agent 查询工具

MCP 客户端以 stdio 启动 `node`，唯一参数为本仓库 `scripts/agent.mjs` 的绝对路径。工具读取当前项目本地归档，客户端无需指定工作目录。用 `npm run test:agent` 检查握手、工具发现、分页与参数校验。

1. 调用 `list_runs`，按需传入 planId、sha、offset 或 limit，取得运行 ID。
2. 调用 `explain_run`，传入 runId 和可选的 caseId，返回用例断言、期望与实测、证据位置及文件可用性。未入选与已选但缺少结果分别显示 NOT_SELECTED 和 MISSING。
3. 调用 `get_impact`，传入 planId 和可选的 caseId，核对提交、依赖路径、调整理由和覆盖缺口。

运行浏览器验收后，使用 `node scripts/check-agent.mjs checkout-XXXXXX/defect-first` 核对该次样例的金额断言、截图、轨迹和两层依赖路径。将 checkout-XXXXXX 换成实际运行目录名。

## 从 Agent 发起版本分析

先在工作台根目录运行以下命令。把路径换成自己的 Git 仓库根目录。项目编号可使用字母、数字、下划线和连字符。

```powershell
npm run project:add -- myapp "D:\projects\my app" --preview
npm run project:add -- myapp "D:\projects\my app"
```

预览展示 HEAD、第一父提交、生产 Java 文件数和已有用例数，不写登记表。正式登记后重新打开「用例管理」，新增用例并关联 Java 类全限定名，再从「新建分析」选择项目和版本。默认从空用例目录开始，各项目独立保存修订。已有用例文件可在登记时传入 `--catalog 文件路径`。默认登记表为 `.local/projects.json`，重复编号不会覆盖旧项。登记不会自动授权执行项目代码。运行 `npm run test:registration` 可验证整个接入流程。

使用随附的订单样例时可直接执行以下命令，分析版本可选 baseline 和 defect。

```powershell
$repo = node scripts/create-fixture.mjs
npm run project:add -- order "$repo" --catalog fixtures/catalog.json
```

手工编辑登记表时可追加具有唯一 id、repo、catalog 的对象。相对路径从工作台根目录解析。MCP 宿主需能找到 JDK 21+ 和已构建的 JAR。可通过环境变量 REGRESSION_PROJECTS 指定单独的登记文件。

先调用 list_projects，再调用 analyze_versions，参数示例为 `{"projectId":"order","base":"baseline","target":"defect","depth":3}`。调用 draft_plan 时传入返回的 analysisId。分析保存了当时的用例目录，即使用例库随后发生变化，仍可恢复同一份推荐。确认步骤使用上文的命令行入口。执行 `node scripts/check-agent-analysis.mjs` 验证从 Agent 到命令行再回查的全过程。

## 通过 MCP 执行已确认的订单测试

当前执行器仅支持仓库自带的订单样例。只有明确写入本地登记文件 orderFixtureCommits 数组的可信样例提交才可编译运行。不要把未知项目提交加入这个列表。可在上方登记样例时使用以下 PowerShell 表达式生成登记对象，保留已有项目条目。

```powershell
@{id='order'; repo=$repo; catalog='fixtures/catalog.json'; orderFixtureCommits=@(git -C $repo rev-parse defect)}
```

确认计划后调用 run_plan，传入已确认的 planId、完整 targetSha 和唯一 requestId。运行通过本机 Playwright 浏览器访问回环地址。首次调用等待执行完成，重复请求复用运行编号；如需独立复跑，请换用新 requestId。get_status 按 requestId 返回状态和计数，explain_run 按 runId 展开证据。执行进程异常退出且未归档时，状态为 INTERRUPTED，可采用新请求编号复跑。

在已配置浏览器和 JDK 的环境中执行 `node scripts/check-agent-analysis.mjs --browser`，自动验证未登记目标被拒绝、同一请求的并发去重、复查与金额断言。该测试在独立样例目录写登记文件。

## 本地运行工作台

运行 `npm start` 后打开 http://127.0.0.1:4173/ 。通过 PORT 环境变量可指定其他端口。服务只监听本机，读取与 Agent 相同的运行归档。左侧可按 SHA、运行编号和状态筛选，右侧查看计划编号、预期与实际值、依赖路径、人工调整及本地证据路径。

首次使用请先执行 `npm run demo:browser` 生成对照记录，再用 `npm run test:web` 验证浏览器端筛选、用例明细及窄屏布局。

### 在网页上生成和执行计划

点击“新建分析”，选择已登记项目，填写基线、目标版本及传播深度。生成计划后核对依赖路径和未绑定类型。补选或取消用例需要填写原因。确认后可在网页执行已登记的订单样例提交，完成后自动定位到对应报告。其他项目可生成并确认计划，当前执行器仅支持内置订单样例。

执行 `node scripts/check-workflow.mjs` 会创建独立样例，使用真实浏览器完成分析、补选库存检查、确认、执行及结果核对。该流程需 JDK、已打包的分析器与可用的 Playwright 浏览器。

版本输入框可从已登记项目的最近 100 个提交中选择，也可手工输入更早的版本。生成计划后展开 Java 文件行可查看新旧内容，红色为删除，绿色为增加。预览按分析时保存的两个提交 SHA 读取，工作区修改不会混入。其他类型文件只显示变更类型与路径。

## 导入 Maven Surefire 结果

使用已确认计划编号、目标提交完整 SHA、独立构建编号和映射文件导入一批 UTF-8 XML。映射文件将计划中选中的用例编号对应到报告里的 classname#name，例如 `{"TC-ROUND":"demo.CheckoutTest#roundsAfterSum"}`。

```powershell
$reports = Get-ChildItem .\target\surefire-reports\TEST-*.xml | Select-Object -ExpandProperty FullName
node scripts/import-results.mjs $planId $sha build-001 bindings.json @reports
```

同一构建的全部文件应一次提交。相同文件按 SHA-256 去重。同一计划与构建编号重复导入相同内容复用原记录；改动文件或映射会触发冲突。独立重跑请换构建编号。XML 不足以证明代码版本，系统会校验声明 SHA 与计划目标一致，并在工作台中标识来源。参数化测试名须按报告原文填写，无法唯一匹配的结果进入 unmatched。运行 `npm run test:surefire` 可验证相关规则。

### 用真实 Maven 构建复核金额缺陷

确保 mvn 在 PATH 中并已打包分析器，运行 `npm run demo:maven`。脚本在独立 Git 工作树分别构建 baseline、defect 和 fixed，各执行三条 JUnit Jupiter 用例（舍入、普通结算、库存）。用于回测基线的计划从 defect 反向比较至 baseline，确保导入的 SHA 始终是对应计划的目标提交。

每次测试都从本次工作树读取 Surefire XML，重复导入并核对运行编号，再通过工作台共用的查询服务检查实际结果。验收要求基线和修复版均通过，缺陷版只有金额边界失败，失败消息包含期望 0.09 和实测 0.10。缺陷来自可控样例，适合与 Playwright 观察交叉验证。

脚本将全量执行记录及相邻版本的状态变化写入 .local/experiments/junit-*/execution.json。仅 PASS 转 FAIL 计入新增失败，FAIL 转 PASS 单列为修复。七种策略离线复用同一组全量结果，recall 表示选中的新增失败用例占比，无新增失败时为 null。extra 表示选中但未新增失败的用例，其中可能包含有价值的回归检查。

## 批量比较回归用例选择策略

构建分析器后运行 `npm run experiment` 生成订单样例，或运行
`npm run experiment -- <本地仓库路径> <用例目录JSON> <样本JSON>`。样本结构见 fixtures/samples.json。
在分析前独立标注每对版本应复测的用例 relevant 及理由 reason，同一批共用一份用例目录。

每对提交只分析一次。从最短依赖路径筛选出七组结果，包括全量、文件映射、直接类关联、
目标版本三层、双版本一至三层。各组共享解析结果，不能据此比较运行耗时。
.local/experiments/batch-* 保存输入快照、各样本原始分析报告、含用例 ID 明细的 results.json
及逐样本 metrics.csv。召回率为命中数除以标注数，精确率为命中数除以选中数，
缩减率为未选数除以总数。分母为零时 JSON 为 null，CSV 留空。
diagnostics 统计两版诊断和分析范围外的变更，解释结果前需检查原始报告。

订单样本为人工构造，标注表示复测需求。用例被选中不代表会失败。
当前样本中目标版本三层和双版本三层的选择结果一致，不能据此断言双版本更优。
运行 `npm run test:experiment` 验证指标和用例明细。

### 在工作台核对实验结果

运行 `npm start` 后点击「实验对比」，选择批次和版本对。人工标注批次按应复测集合计分，JUnit 批次按新增失败集合计分。点击策略可查看用例编号，点击「查看目标运行」可核对原始断言。窄屏可横向滚动表格。

先运行 `npm run experiment`、`npm run demo:maven` 和 `npm run test:dispatch` 生成三类示例，再运行 `npm run test:lab` 做浏览器验收。浏览器测试使用每类最近的一个批次，建议在订单样例环境运行。

### 通过 Agent 核对漏选

先调用 `list_experiments` 获取批次 id，支持 offset 和 limit。调用 `compare_strategies` 传入 id、从 1 开始的 sample 和可选 caseId。返回的 total 是批次内样本数。basis 为 NEW_FAILURES 时，可用 targetRun 和 caseId 调用 `explain_run` 查阅 JUnit 断言。LABELED 只代表人工标注。指定 caseId 时 selected、missed、extra 为该用例的布尔标记，召回率等指标始终按整个样本统计。

### 查看浏览器失败证据

执行 `npm run demo:browser` 后，在工作台按「断言失败」筛选，展开 TC-ROUND 可预览失败截图、下载 PNG 和 Playwright 追踪包。下载后在本地执行 `npx playwright show-trace <trace.zip 路径>` 查看操作时间线和网络请求。追踪包可能含页面内容及请求数据，分享前请核对。

工作台仅提供归档结果已登记的 failure.png 和 trace.zip。文件缺失或链接指向其他位置时显示不可用。运行 `npm run test:web` 验证截图解码、追踪包下载与无效证据请求。

### 浏览器执行异常

订单页面执行时记录脚本异常、HTTP 错误响应及网络失败，每条用例最多记录 20 条诊断，每条消息最多 500 个字符。HTTP 和网络事件保留路径，省略查询参数。事件供排查使用，测试状态仍由断言与执行结果决定。页面可用时 FAIL 与 ERROR 都尝试截图。截图和追踪包写入失败会追加诊断，保留原始结果。工作台和 MCP 的 explain_run 均显示 diagnostics。

运行 `npm run test:browser-errors` 在临时本地站点验证订单请求返回 503、页面抛出异常、订单编号异常以及证据写入失败。

## 项目用例版本

工作台与 MCP 的项目分析共用项目用例目录。首次保存前读取登记的 catalog 文件，首次保存后从 .local/catalogs 下读取该项目最新的完整快照。项目编号、仓库路径和目录文件路径共同决定快照位置。修改登记路径会切换到独立的快照序列。原始 JSON 和已有分析不变，命令行直接指定 JSON 的实验仍使用指定文件。

GET /api/catalog?projectId=order 返回 version、token、catalog。POST /api/catalog 使用同源 JSON，提交 projectId、token、id、revision、title、types。新建时 revision 为 0，修改时传当前修订号，保存后自动加一。并发写入仅允许同一版本的一次提交成功。执行 `npm run test:catalog` 验证并发、隔离及历史推荐。

内置 Playwright 订单执行器只支持三个预设用例的第 1 版。新增或修订后的用例可以参与推荐和计划确认，需要匹配的执行器或外部测试结果才能核对执行。

点击工作台「用例管理」选择项目，可查看用例编号、修订号和绑定类。选择「＋ 新增用例」填写编号与标题，每行输入一个 Java 类全限定名。已有编号只读。保存后重新发起分析即可应用新绑定。执行 `npm run test:workflow` 验证新增、修改、重新分析与真实浏览器执行。

### 从工作台导入外部执行结果

确认计划后展开「导入 JUnit XML 报告」，核对完整目标提交，填写构建编号，选择最多 30 份合计不超过 8 MiB 的 UTF-8 XML 报告。预览只解析文件，不保存运行。为选中用例逐个绑定测试方法，再核对提交并确认导入。未匹配结果和缺失用例会保留在核对结果中。重复测试方法需要先在报告源区分名称。

Web 入口接收文件内容，不接受本地文件路径。报告版本由导入者声明，系统核对计划目标并记录原始文件摘要。相同计划和构建编号的重复导入必须使用相同报告及映射。

运行 `npm run demo:maven` 后，使用输出中的缺陷工作树路径执行 `npm run test:web-import -- <缺陷工作树路径>`，验证真实报告导入、方法冲突拦截、修订版用例及金额断言。

计划确认时工作台会检查目标 SHA 是否登记给订单执行器、每个选中用例的修订是否受支持。只有两项均通过时才显示执行按钮。Agent 可以调用 `execution_options` 传入 planId 获取 registered、unsupported 与 canRun。该检查不启动浏览器，执行时仍会核对本地 Git 提交。

### 检索计划归档

Agent 的 `list_plans` 和工作台 GET /api/plans 支持按项目编号、计划编号或提交 SHA 搜索（search），按 DRAFT 或 CONFIRMED 筛选（status），用 offset 与 limit 翻页。保存时间取本地快照的文件修改时间。重复保存相同内容会复用原编号。完整性校验失败的快照不参与列表，另列于 warnings。用 `get_impact` 和 `execution_options` 可继续核对选择原因及执行条件。

在「计划历史」按项目、计划编号或提交 SHA 查询，选择草稿可继续调整并确认。选择已确认计划可查看当时的选择理由、重新执行受支持的计划或导入外部报告。重新打开不会自动执行测试。手动发起的新执行使用新的请求编号。点击「保存草稿」可将勾选和调整理由保存为独立快照，刷新后在「计划历史」中选择「已调整草稿」继续。没有点击保存的调整不会跨刷新保留。保存时允许暂缺理由或清空选择，确认时必须至少选中一条并补齐每项调整的理由。

命令行使用 `npm run plan -- save <草稿编号> <edits.json>` 保存草稿。调整文件包含相对原始推荐的全部差异，传空数组会恢复最初的草稿。使用 `npm run plan -- confirm <保存后的编号>` 确认已保存的选择。原始草稿和已确认快照均保留。

### Java 接口调用传播实验

运行 `npm run test:dispatch` 在临时 Git 仓库中编译并运行三个版本。ServiceLoader 选取的优惠实现先返回 90 分，修改后返回 95 分，删除后由默认实现返回 100 分。保留的 report.json 对比首尾版本。实验同时检查方法引用、静态调用、具体类调用和共享父接口的另一子接口。

分析器为项目内接口实例方法及方法引用添加 INTERFACE_DISPATCH 候选边。沿项目内 extends 与 implements 查找非抽象实现，尽量用接收者静态类型限制范围。依赖图没有运行时注入信息，无法解析接收者时按声明接口保守估计。普通类型引用不会自动展开为实现类。报告 1.1 将识别的服务配置单列为 serviceChanges。

删除优惠实现的受控样例中，目标图已无被删类型，基线图仍保留结算入口到该类型的调用路径。仅目标图会漏选 Checkout，双版本可选中。Probe 对三个版本分别执行五条用例，Checkout 和 ReferenceClient 均以 90 分为预期值，另三条对照预期 100 分。按基线通过、目标失败计算新增失败。该样例用于展示差异，不能据此推断一般项目的召回率。

每次成功运行会生成 .local/experiments/dispatch-*/execution.json 与三份原始分析报告。三组样本共用原始版本作基线，分别比较修改实现、删除实现和仅调整服务顺序。Agent 使用 list_experiments 取得 DISPATCH 批次后，调用 compare_strategies 并指定 sample 为 2、caseId 为 Checkout 即可检查删除场景的实测值、基线调用位置和漏选策略。

工作台「实验对比」选择「接口调用实验」，切换到「原始实现 → 删除优惠实现」。表格列出五条用例的预期值与两端实测值。展开「查看接口候选路径」可查看旧版 Checkout.java 与 ReferenceClient.java 的调用位置。点击「目标版三层」和「双版本三层」对比漏选名单。

### ServiceLoader 配置变更

分析器从两端 Git 提交直接读取 src/main/resources/META-INF/services 下以服务全限定名命名的 UTF-8 文件。按首次出现顺序保留提供者，忽略空行、注释和重复项。增删提供者时比较各自版本的注册集合，共同提供者相对次序改变时保守纳入全部提供者。仅由配置触发的传播首先匹配服务接口与调用接收者的静态类型，再沿反向依赖传播。无法读取的配置保留诊断。

此规则覆盖项目内可解析的接口与提供者，不追踪外部 JAR、运行时注入、模块描述符或跨接口转型。匹配接口的调用未必实际使用 ServiceLoader，仍需复核推荐。仅调整服务顺序样例中，Java 类型变化为零，实际失败两条，另外三条对照保持通过。

在工作台「实验对比」选择接口调用实验的第三组「仅调整服务顺序」，可核对两端配置顺序、传播提供者及实测金额。新建分析和计划历史也展示服务变更。Agent 通过 analyze_versions、get_impact 或 compare_strategies 查看 serviceChanges。历史版本没有此字段时不显示配置面板。

### 运行结果对比

Agent 使用 list_runs 获取运行编号和范围，调用 compare_runs 并传入 baseRun、targetRun。仅比较同一项目和同一执行器的运行。无项目编号的内置订单样例限制在同一批次，其他未登记归档限制在同一计划。方向由调用者指定，允许对同一提交的两次执行进行复测比较。

以用例编号匹配，仅在修订号、标题、关联类、测试方法、断言预期和判定规则一致，且两端均有通过或失败结论时分类。缺失、未入选、跳过、执行错误及标准变化均单列为不可比较。持续失败仅说明两次均失败，具体原因需查看两次断言。执行 `npm run test:comparison` 验证分类。

工作台选择一条目标运行，展开「与其他运行对比」，选择基线运行。列表包含同范围、同执行器的其他归档，不受左侧状态筛选影响。表格展示两侧用例版本、执行状态和不可比较原因。点击「查看基线运行证据」可切换至该运行的断言与截图。

### 方法变更定位

报告 1.2 在 changes[].methods 中输出直接声明的方法与构造器变更。signature 使用源码里的方法名和参数类型，构造器记作 <init>，可变参数按数组匹配。before 与 after 含路径和从 1 开始的起止行号，范围包含声明及方法体。单侧不存在时位置为 null。参数类型或方法名改变会列为删除与新增，不推断重命名。

比较前去除注释并统一 AST 输出，嵌套类型单独归属。字段、导入等变更可能只有类级记录。UNKNOWN 类型不推断方法增删。方法明细用于定位，测试选择仍按类级依赖传播。执行 `npm run test:methods` 和 `npm run demo:analyze` 验证。

工作台分析及历史计划显示全部变更方法。运行详情按用例推荐路径的起始变更类筛选方法列表。Agent 调用 get_impact 查看 changes[].methods，调用 explain_run 并传入 caseId 可查看该用例的 methodChanges。只展示对应分析快照的源码位置，不推断某个方法一定引起断言失败。旧归档缺少方法数据时不显示该面板。

### 方法调用路径

分析报告 1.3 的 recommendations[].methodPaths 从用例绑定类中的调用者追踪到变更方法，记录基线或目标版本、声明签名、调用文件与行号。对每个变更方法按调用次数做反向广度优先遍历，包含类内调用和可解析的方法引用，使用与类图相同的深度上限。用例仍按类绑定，路径表示静态可达性，不证明某次运行执行了该分支。

仅收录能匹配项目源码声明的方法调用。动态分派、构造器调用、字段初始化、反射和无法解析的目标可能没有方法路径，仍保留类级推荐。使用 npm run test:methods 可验证同名重载的区分和方法引用。

工作台的计划用例和运行详情可展开「静态方法调用链」，按基线和目标版本查看调用顺序、源码行号与方法引用。路径随用例保存在计划快照，Agent 可读取 get_impact 的 items[].methodPaths 或 explain_run 的 cases[].methodPaths。旧快照缺少该字段时仍显示原有类级推荐。

### 订单样例运行时证据

运行 `npm run demo:browser` 后，在工作台展开用例的「运行时调用栈」。示例在折扣和库存方法内使用 StackWalker，按串行用例记录当前线程的项目栈帧、参数类型和行号。只有执行器设置 order.probe 时才采集，不保存调用参数值。每个用例的 result.json 及运行归档 run.json 均包含 stacks。临时 probe.tsv 在下一条用例开始前清空。

Agent 的 explain_run 返回 stacks 与 observedPaths。只匹配当前提交对应版本的静态 CALL 路径，逐帧检查调用者签名、调用行号和末端方法。其他提交、方法引用及异步边界不作路径确认。该证据只覆盖预设探针，不代表项目完整覆盖率。旧版样例或外部报告没有调用栈时，不能据此判定方法未执行。

### JaCoCo 变更行覆盖率

在工作台导入 JUnit XML 时可同时选择同一构建的 JaCoCo XML。预览和归档详情按目标版本展示行号、命中及遗漏指令数。命令行用 `npm run import:surefire -- <计划编号> <目标SHA> <构建编号> <映射JSON> --jacoco <jacoco.xml> <JUnit报告...>`。Agent 的 explain_run 返回运行级 coverage。覆盖率文件的 SHA-256 纳入重复导入检查，提交和构建对应关系由导入者确认。

只统计 src/main/java 下 Git 差异在目标端新增或替换、有 JaCoCo 指令记录的行。至少一条指令命中即为行命中，部分覆盖同时单列。分母为零时 ratio 为 null。缺少报告的文件列入 missingFiles，不进入分母。相同包和文件名的多模块报告因映射不唯一会被拒绝。统计是整次构建的结果，不能归因到单个用例，也不能判断业务正确性。

确保已打包分析器、JDK 21+ 与 Maven 在 PATH 中。运行 `npm run demo:coverage` 下载或复用并校验 JaCoCo 0.8.13 探针和 CLI，在三个独立工作树执行订单 JUnit 全量测试并导入覆盖率。工具保存在 .local/tools。执行 `npm run test:coverage` 检查边界，使用 `npm run test:web-import -- <缺陷工作树路径> --coverage` 验证真实报告。

### 逐用例采集 JaCoCo 数据

执行 `npm run demo:isolated`，在订单缺陷工作树中为三个 JUnit 方法分别启动 Maven 测试，逐次移走 jacoco.exec 和 Surefire 报告，再生成各自的覆盖率 XML。舍入与普通结算都命中两条变更行，只有舍入失败，库存命中零条。工作台按用例展开覆盖明细，MCP explain_run 通过 cases[].coverage 返回，运行级 coverage 保持为空。

其他项目可以使用 `npm run import:isolated -- <manifest.json>`。文件示例如下，替换为已确认计划的完整编号、目标提交及实际报告。相对文件路径以清单目录为准。

```json
{
  "planId": "<64位计划编号>",
  "sha": "<40位目标提交>",
  "executionId": "build-27-isolated",
  "pairs": [
    {
      "caseId": "TC-ROUND",
      "test": "demo.order.CheckoutTest#roundsAfterSum",
      "junit": "TC-ROUND-junit.xml",
      "jacoco": "TC-ROUND-jacoco.xml"
    }
  ]
}
```

每份 JUnit XML 必须只含一个与声明匹配、未跳过的测试。用例与方法一一对应，报告摘要参与重复导入检查。导入者需要保证每份 JaCoCo 数据仅来自对应的单独执行（可能包含初始化和清理代码），XML 本身不能证明测试归属。未提供结果的计划用例按缺失处理。修改既有报告映射时使用新的执行编号。

### 用例优先级离线回放

对逐用例采集的运行，在工作台「用例优先级回放」或 Agent 的 explain_run（仅传 runId）查看 priority。比较计划顺序、按命中变更行总数降序、每一步优先选择新增命中行最多的用例。分数相同时保持计划顺序。按文件路径和行号区分覆盖项，部分命中计入覆盖。所有选中用例必须有相同的可执行变更行和每行指令总数，报告缺失或不兼容时暂停计算。

每一步列出新增与累计覆盖数。meanPrefixCoverage 是各步累计覆盖率的算术平均，firstFailure 是排序后首次断言失败的位置（从 1 开始）。没有失败或存在缺失、错误、跳过等无有效结论的用例时该位置为空。排序只读取覆盖信息，完成后才核对失败位置。数据来自本次执行，属于事后回放，不能据此宣称首次执行会提前发现错误。运行 `npm run test:priority` 验证同分、重叠覆盖、不同文件同一行号、结果独立性及不兼容报告。

### 用基线覆盖率安排目标执行顺序

运行 `npm run demo:prospective` 在两个独立工作树完成六次 Maven 单方法执行。为观察排序变化，演示刻意把库存放在初始计划首位。程序先采集基线数据，按基线变更行的新增命中数冻结顺序，然后才创建目标工作树并按新计划执行。这个受控顺序仅验证机制，不能代表一般项目的提速幅度。

实际项目可使用 `npm run plan -- schedule <已确认计划编号> <baseline.json> ADDITIONAL`，或选择 TOTAL。清单使用与逐用例导入相同的 pairs 格式，每项补充 revision，顶层 sha 填完整基线提交号。文件路径相对于清单。仅支持有旧侧可执行变更行、所有入选用例均有可比覆盖数据的情况。纯新增代码没有旧侧记录时保留原计划。外部报告来源和基线提交关系由提供者保证。

按旧文件路径和旧行区间匹配，原计划顺序用于打破同分。新计划保持选择集合不变，记录原计划编号、基线 SHA、报告摘要和排序步骤。目标 Surefire 结果要求方法绑定与基线一致。工作台计划历史、运行详情和 MCP get_impact、explain_run 返回 schedule。外部运行的实际执行次序需由执行方保证。执行 `npm run test:schedule` 检查旧侧坐标、提交和修订校验。

在工作台打开「计划历史」，搜索演示输出的 original plan 编号，展开「用基线覆盖率重新排序」。选择 baseline.json 和清单引用的全部 XML 文件（最多 100 对，合计 8 MiB）。浏览器按文件名匹配，重名文件需先改名并同步修改清单。服务端接收报告内容，不读取清单里的本机路径。

预览中可对照三种顺序的逐步覆盖情况。核对基线来源后，选择总覆盖行优先或新增覆盖行优先，保存为独立的已确认计划。更换文件需重新预览。使用 `npm run test:web-schedule -- <original计划编号> <baseline.json路径>` 可复测上述演示的移动端布局下的操作流程。

### 在工作台导入目标版本逐用例报告

完成上面的演示后，打开新增覆盖行优先计划，展开「导入逐用例覆盖率报告」。选择目标工作树的 manifest.json 和清单中全部 JUnit、JaCoCo XML。目标清单须包含 planId、sha、executionId 和 pairs。网页要求每组提供 caseId、revision、test、junit 和 jacoco。命令行兼容未提供 revision 的旧清单，提供时同样校验。

预览逐条列出断言状态和变更行命中数。缺报用例会标出，确认后才写入运行历史。报告由用户提供，仍需人工核实每份覆盖率文件确实来自对应测试的独立执行。演示可用以下命令连测基线排序、修订号校验、目标导入和订单金额断言。测试为每次导入创建独立构建编号。

```powershell
npm run test:web-schedule -- <原计划编号> <基线工作树>/baseline.json <目标工作树>/manifest.json
```

### 通过 Agent 解释排序与首个失败位置

1. 调用 `list_plans` 查找带有 strategy 和 parentPlanId 的确认计划。用 `explain_schedule({ planId })` 查看原位次、排定位次、基线方法和报告摘要。hit 是该用例命中的基线变更行数，added 是此前尚未命中的行数，cumulative 是累计命中数。
2. 用 `list_runs({ planId })` 找到目标运行，调用 `explain_schedule({ planId, runId, caseId })`。caseId 可省略。指定时只筛选行，首个断言失败位置仍按整个计划计算。目标覆盖率与基线覆盖率各自使用对应版本的行号。
3. replay 复用同一组目标结果，假定换序不改变各用例结果。位次从 1 开始。存在缺报、跳过或执行错误时 complete 为 false，两种位次都为空。全通过时 complete 为 true，位次同样为空。actualOrderVerified 为 false，不能据此认定实际耗时缩短或失败由本次变更引入。

运行 `npm run test:agent -- <demo:prospective输出的目标运行编号>` 可通过 MCP stdio 客户端验证订单示例。

### 区分新增失败与持续失败

新生成的排序计划在 schedule.evidence 中保留基线 JUnit 的 PASS 或 FAIL。运行详情的「执行前排序」和 Agent 的 explain_run、explain_schedule 可按相同用例修订和测试方法对照目标 Surefire 结果。通过转失败记作新增失败，失败转失败记作持续失败，失败转通过记作已修复，通过转通过记作持续通过。分类描述断言结果变化，不能证明缺陷根因或测试方法内部逻辑保持不变。

旧计划不补写结论。基线结果缺失、执行器不同、用例修订或方法不一致、目标缺报或无有效断言时，对应用例不可比较。replay.observedNewFailures 只计已确认的新增失败。全计划均可比较且存在新增失败时，originalFirstNewFailure 和 scheduledFirstNewFailure 才会给出首个新增失败的位次。重新使用旧基线报告生成计划会得到包含断言状态的新编号，既有运行仍绑定原计划。

### 演示相同用例数量下的失败发现情况

在目标运行详情展开「执行前排序」，拖动「模拟执行用例数」滑块，或用方向键改变数量。两行分别列出原计划与排序计划前 N 条用例、断言失败数和可比较时的新增失败数。使用 demo:prospective 的订单样例时，取 1 条可观察到库存与金额舍入用例的差异，取 2 条可看到两种顺序都已包含失败用例。

回放只使用同一批目标结果，不会重新运行测试。用例数不代表时间，失败用例数不等于独立缺陷数。目标结果不完整时隐藏滑块。旧计划未记录基线断言时，只展示目标失败数。test:web-schedule 传入目标清单时也会导入一次部分报告来验证缺报提示。

### 实测首次失败与完整执行时间

在具备 demo:prospective 所需环境的本机运行 `npm run demo:timing`。先用 3 次独立 Maven 测试采集基线，冻结新增覆盖行优先计划，再在相同目标提交的 4 个新工作树中各执行 3 次单方法测试。两轮分别采用「原计划、排序后」和「排序后、原计划」的次序。每次执行均导入本地历史，命令最后输出 timing.json 路径。

- `npm run report:timing -- <timing.json路径>` 核对计划、提交、方法、修订、断言、JUnit 摘要和时间区间，并输出每轮配对值。差值为排序后减原计划，负数表示本轮用时减少。需保留本地计划与运行归档。
- `npm run test:timing -- <timing.json路径>` 验证配对计算并模拟缺组、重复、错序、摘要不符和时间重叠等异常。
- 计时使用单调时钟，单位为毫秒。每组从进入测试循环开始，首次失败时间截止到首个断言失败的 Maven 进程退出，包含此前用例的报告转换。总时间截至最后一次覆盖率转换完成。计入 Maven 启动、编译与测试，排除基线准备、工作树创建和结果归档。报告校验不能独立证明本地时钟读数真实。
- 此实验刻意安排库存用例在原计划首位。每组都运行全部用例，首次失败提前并不意味着总耗时缩短。两轮样例只用于展示测量方法，机器负载、缓存及 JVM 启动都会影响结果。

### 从实测批次追溯到断言

完成 demo:timing 后，在工作台「实验对比」中选取「排序耗时实测」。每轮分别显示首次失败和完整执行时间，保留到毫秒。点击「查看原计划运行」或「查看排序后运行」可追踪对应的运行编号与断言差异。工作台从本机 .local/fixtures/order-XXXXXX/timing.json 发现已完成的批次，打开详情时再核对四次运行和计划。请保留对应的样例目录、运行和计划归档。

Agent 通过只读工具 `measured_timing({})` 列出批次，以 `measured_timing({ id })` 查询配对数据。id 为包含 timing.json 的目录名。每轮 original 和 scheduled 包含实际用例顺序、首个失败位次、计划和运行编号，耗时字段单位为毫秒。可将 runId 传给 explain_run 进一步查看证据。

用 `npm run test:agent -- <批次编号>` 核验 MCP 查询。已有 JUnit、人工标注和接口实验批次时，可用 `npm run test:lab -- <批次编号>` 同时验证移动端表格、差值与运行跳转。

### 从已确认计划直接运行本地 Maven 测试

普通登记项目可从本机命令行运行可信提交。网页和 Agent 的直接执行按钮仍仅支持已授权的订单样例。本命令会执行项目中的构建插件和测试代码，独立副本只用于隔离工作区变更，不提供安全沙箱。请先核实提交来源，准备好项目需要的 JDK、Maven 和依赖。

如果每条入选用例都已在确认计划中绑定方法（包括批量导入的用例），或排序计划已有完整方法证据，可以省略绑定文件。先预览计划中的方法，再核对目标 SHA 并执行。后续编辑目录不会改变历史计划的绑定。

```powershell
$plan = "替换为已确认的计划编号"
node scripts/maven-plan.mjs $plan
$sha = "替换为核对过的完整目标提交号"
npm run maven:plan -- $plan --execute $sha
```

同样的省略方式适用于下文的 `--baseline` 和 `--execute ... --coverage`。若提示缺少绑定，按以下步骤准备完整文件。文件不能覆盖已冻结的方法。

1. 在工作台确认计划，复制计划编号和完整目标 SHA。用下面的命令生成方法绑定模板，目标 SHA 输出到标准错误。使用 PowerShell 7 可直接保存 UTF-8 文件。
2. 保留每条 caseId 和 revision，将 test 填为全限定类名和方法名，例如 `demo.order.CheckoutTest#roundsAfterSum`。基线排序计划会预填方法。清单中的顺序不影响执行，实际顺序取自已确认计划。
3. 核对目标提交后执行。运行结束后可用输出的 runId 在工作台查找断言与用例信息。

```powershell
$plan = "替换为计划编号"
$sha = "替换为完整目标提交号"
node scripts/maven-plan.mjs $plan | Set-Content -Encoding utf8NoBOM .local/methods.json
# 编辑 .local/methods.json 后再执行
npm run maven:plan -- $plan .local/methods.json --execute $sha
```

当前支持根目录有 pom.xml 的单模块项目、标准 Surefire 报告路径和每个方法只产生一个测试记录的普通 JUnit 用例。方法选择器仅支持 ASCII 标识符，不支持参数化测试。每条方法单独启动 Maven，最多等待 180 秒。执行器单独检出目标提交，核对 HEAD 和已跟踪文件，按计划顺序收集报告。构建使用 maven.test.failure.ignore 以便断言失败后继续执行，结果取自 XML。所有方法报告齐全才导入运行历史。

退出码 0 表示全部通过，1 表示已归档但存在失败、错误或未完成项，2 表示计划、构建或报告异常。构建副本、请求、日志与已有 XML 保留在 .local/maven-runs 下，可能占用较多磁盘。使用 `npm run test:maven-plan` 验证正常报告、断言失败、错误方法和构建失败。

### 为已登记的 Maven 项目采集逐用例覆盖率

在上一节方法绑定完成后，可在目标执行前用基线数据排序。请分别核实两个提交都可安全构建，且绑定方法在两个版本都存在。以下命令使用 PowerShell 7，沿用前面的 $plan、$sha 和 methods.json。每步都应检查输出后再继续。

```powershell
$base = "替换为计划中的完整基线提交号"
$baseline = node scripts/maven-plan.mjs $plan .local/methods.json --baseline $base | ConvertFrom-Json
$baseline
# 检查 file 和每条 verdicts，再冻结排序
$ordered = node scripts/plan-cli.mjs schedule $plan $baseline.file ADDITIONAL | ConvertFrom-Json
$ordered.schedule.steps
# 核对新计划和目标提交后执行
npm run maven:plan -- $ordered.planId .local/methods.json --execute $sha --coverage
```

基线命令只采集 baseline.json 及独立报告，不写入目标运行历史。基线有断言失败时退出码为 1，仍可保留该结论用于后续比较。执行错误或跳过无法生成可用的排序证据。目标命令可单独对原计划使用 --coverage，不要求先排序。目标报告和 manifest.json 保存在输出的 directory 下，运行历史自动关联各用例的变更行命中数据。

首次采集按 SHA-256 核对 JaCoCo 0.8.13 的代理和 CLI，缺少工具时会从 Maven Central 下载。每次依靠 Surefire 的 argLine 加载代理，需要启用独立测试 JVM，现有自定义 argLine 或覆盖率插件可能冲突。每条测试写入单独的执行数据文件。执行 `npm run test:maven-plan -- --coverage` 验证基线采集、排序、真实失败和目标覆盖率归档。

### 从 Git 提交发现 JUnit 方法并下载绑定文件

重新构建分析器后，在已登记项目的确认计划中展开「绑定 Maven 测试方法」，点击「查找 JUnit 方法」。为每条用例选择唯一的方法，检查目标源码位置、基线同名标记和用例语义，点击「下载方法绑定 JSON」。所有入选用例绑定到不同的有效方法后，页面会按实际计划编号和完整提交号显示普通回归与逐例覆盖率命令。手动绑定时请把下载文件放在工作台根目录并保留文件名，计划已固定全部方法时可以直接复制命令。若基线没有唯一的同名方法，页面会列出涉及的用例并隐藏基线采集命令。目标版本重名或选择器不支持的方法会在网页和 Agent 的 discover_junit 结果中列出警告并从候选中排除。

下载文件可以直接替代前文的 .local/methods.json。排序计划只允许绑定已冻结的方法。

只读 Agent 工具 `discover_junit({ planId })` 返回计划入选项、目标候选方法、基线同名标记和解析警告。命令行可用 `java -jar target/version-regression.jar --junit <仓库> <提交>` 查看单个版本。扫描读取 Git 中的 src/test/java，不编译或运行项目，也不读取未提交修改。

候选范围为顶层具体类中常规 JUnit 4 和 Jupiter 的无参 void 测试方法。暂不覆盖嵌套类、继承、参数化、动态测试或自定义组合注解。按语法识别注解与导入，存在同名类型、条件禁用或自定义扩展时仍需人工核对。基线同名不代表断言相同。执行 `npm run test:discovery` 验证识别边界，`npm run test:workflow` 验证网页选择及下载。

### 核对同名测试的源码变化

分析报告 1.4 在 baseTests 和 targetTests 中保存测试方法及所在编译单元的 SHA-256 摘要。摘要基于 JavaParser 去除注释后重新打印的源码。工作台绑定页和 discover_junit 使用分析时的快照，区分方法变化、文件其他内容变化、源码缺失或方法不唯一、摘要一致。旧分析仍可按原提交重新扫描候选。

使用新版分析生成的排序计划会保留核对结果。若发现变化或缺少可辨认的方法，目标断言失败仍正常展示，基线对照标为不可比较，首个新增失败位次留空。两个 Surefire 运行之间的对照也会检查已保存的源码摘要。旧计划没有这项证据时沿用原有方法与修订号校验。

新版报告额外保存 contextHash。普通无继承、无类级注解的测试类中，如果某个无参测试只带单个标记式 @Test，且同文件中没有按名称调用或引用它，计算共享摘要时会清空该方法体。当前方法自身仍单独核对。例如只改金额舍入用例的断言，不再影响同文件内独立的库存用例。

共享字段、初始化、辅助方法、方法签名、导入以及被引用测试的变化仍会触发复核。旧快照缺少共享摘要时退回整文件比较。同名调用可能导致保守判定，反射调用、跨文件依赖、项目配置和环境变化无法仅靠这些摘要识别。运行 `npm run test:test-source` 用 Git 提交和独立的模拟 XML 检查断言修改、格式变化及不可比较处理。

### 跨文件测试依赖复核

新版测试快照在 sources 中保存 src/test/java 下各编译单元的源码摘要和文件引用。分析器根据顶层类型、同包名称、显式导入、静态导入、通配导入和全限定引用构建候选关系。对每个测试文件追踪可达的测试辅助文件，比较两版的路径和摘要。辅助文件增加、删除或修改时，工作台和 discover_junit 返回 changedDependencies，排序计划也会保存这些路径。直接方法和共享上下文均相同时，依赖差异会令对照结果标为 TEST_DEPENDENCY_CHANGED。实际断言仍保留。

该检查以测试文件为粒度，同一文件中的用例共享依赖集合。未使用的导入和同名标识符可能引入额外候选，反射、其他源码根、外部依赖及解析失败的文件可能遗漏。生产源码变更仍由影响分析处理。若仅一侧快照有依赖信息，按证据不足处理。两侧均是旧快照时沿用原规则。

### 查看测试依赖路径

工作台「绑定 Maven 测试方法」和新排序计划的「执行前排序」可展开「查看测试依赖路径」。Agent 工具 discover_junit 的方法记录与 explain_schedule 的 baseline 证据中，dependencyPaths 按变化文件返回 file、base 和 target。每一侧从测试源码开始，沿文件引用逐步到达变化文件。某一侧不可达时对应值为 null，不能据此断言文件已删除。

路径采用广度优先搜索。邻接文件按路径排序，等长时取先发现的一条。每个方法最多列出前 20 个变化文件的路径，changedDependencies 仍保留完整路径名列表。旧排序计划没有路径时仍展示原有证据。运行 `npm run test:test-source -- --browser` 验证双版本路径、循环引用、MCP 查询和移动端切换。

### 复核测试与辅助文件差异

打开确认计划的「绑定 Maven 测试方法」，选择方法后展开「查看测试文件差异」。若有变化的辅助文件，展开「查看测试依赖路径」并选择「查看辅助文件差异」。已保存的排序计划及对应运行也可从依赖路径打开辅助文件差异。仅引用关系变化时，辅助文件本身可能没有直接改动。

MCP 只读工具 `junit_diff({ planId, test })` 返回测试所在文件的 Git 差异，包含文件中其他方法的改动。传入 `dependency` 可查看 discover_junit 所列 changedDependencies 的指定项，序号从 0 开始。工具不接收自定义文件路径或提交号。差异从登记仓库的计划提交读取，需要两版测试依赖快照以及仍然可用的 Git 历史。超过 128000 个字符的差异需在本机 Git 查看。

### 仅测试源码变更时推荐复测

在「用例管理」填写可选的 JUnit 方法字段，例如 `demo.order.CheckoutTest#roundsAfterSum`，或在用例目录 JSON 中设置对应的 junit 属性。每个方法在同一目录内只能绑定一条用例。更改或清空绑定会增加用例修订号，旧计划保持原记录。请先重新构建 Java 分析器，使其能读取新增字段。

计划生成时合并生产代码影响范围和已绑定的测试源码变化。即使没有生产代码变更，新增测试、方法修改、共享上下文或辅助依赖变化也能触发推荐。找不到方法、重复声明或无法确认源码时保守选中并提示复核，请在确认前检查过期绑定。未设置 junit 的用例沿用原有推荐规则。Java 分析报告中的 recommendations 仅反映生产代码，合并结果见工作台和 Agent 的 draft_plan、get_impact 返回的 items 与 testImpact。

已冻结的绑定会预填 Maven 模板和网页方法选择器，执行、基线排序及导入报告时会拒绝不一致的方法。测试源码变化属于复测理由，不直接说明产品存在缺陷。执行 `npm run test:catalog` 和 `npm run test:test-source -- --browser` 验证仅修改测试与共享依赖的场景。

### 直接从用例目录挑选测试方法

在「用例管理」中选择项目和用例，展开「从提交选择 JUnit 方法」。从最近 100 条提交中选择一条或输入完整 SHA，点击「扫描测试源码」。按类名、方法名或路径筛选，核对方法位置后点击「填入当前用例」，最后保存用例。切换提交会清空候选列表，已填入表单的内容保留到手工修改或切换用例。选择器不会自动保存或运行测试。

被其他用例占用的方法会标出用例编号并禁止选择。未找到的绑定、重名声明与解析警告会列在下方。未找到也可能是源码布局或测试形式不受支持，请结合源码判断。Agent 的只读工具 `catalog_junit({ projectId, sha })` 在尚未生成测试计划时也能核对目录，返回 methods、unresolved、ambiguous 和 warnings。该结果以指定提交和查询时的目录版本为准。

### 从测试方法辅助填写关联生产类

重新构建分析器，在用例管理中扫描提交并选择测试方法。若测试直接使用同一提交 src/main/java 下的类型，页面会列出候选类、测试引用行和生产类声明位置。核对后勾选需要关联的类，点击「填入当前用例」。已有手工填写的类型会保留，重复项会合并。仅保存用例后才影响后续分析。

catalog_junit 和新版快照的 discover_junit 返回 targets，每个类型保留一处引用证据。支持显式类型、当前测试使用的字段、显式静态方法导入及类名限定调用。通配导入匹配多个生产类时不自动选取。候选基于语法和项目内类型名，未做完整 Java 符号解析，多态调用、继承字段及动态分派可能遗漏。实际业务关联需要人工判断。运行 `npm run test:discovery` 和 `npm run test:workflow` 验证。

### 同类辅助方法的关联证据

测试方法经同一个类中的辅助方法访问生产类时，工作台会展示调用链和调用行号。Agent 返回的 targets[].via 按调用顺序记录 caller、callee 和 line。直接引用时 via 为空，testLine 是最终引用生产类的位置。存在多条路径时优先直接证据，否则取广度优先遍历中找到的第一条最短路径。

同类调用支持无显式接收者、this 或当前类名限定的调用。根据方法名、实参数量和可变参数筛选，同一调用有多个匹配时跳过。每个声明至多访问一次，互相递归不会无限展开。此路径用于提示静态引用，不能证明运行时实际执行了该分支。

### 跨测试文件的生产类候选

重新构建分析器后，扫描会索引 src/test/java 中的顶层类，再沿静态工具方法、显式静态导入、直接构造的对象和本类显式声明的字段查找辅助方法。每一步按被调用文件自己的包和导入解析。工作台展示调用文件、行号、辅助类全名、方法名及最终引用位置。Agent 的 targets[].via 增加 callerPath、calleePath 和 calleeType，testLine 指向最后一跳所在文件中的生产类引用。

静态分析会跳过无法唯一定位的重载和重复类。可根据方法参数、显式声明的局部变量和 `var x = new Helper()` 追踪调用，并按声明位置与代码块区分同名字段。无法推断类型的局部变量会遮蔽同名字段。工厂返回值、模式变量、继承成员、反射与实际动态分派可能遗漏。建议核对提示后再加入用例目录。运行 `npm run test:discovery` 检查跨包同名类、字段和跨类递归，运行 `npm run test:workflow` 检查网页调用位置。

### 从提交批量建立 JUnit 用例目录

打开「用例管理」，选择项目，在「从提交选择 JUnit 方法」中扫描完整提交 SHA。按类名、方法名或路径筛选后展开「批量新增用例」，逐行核对方法和生产类。改变筛选会清空勾选。每次最多保存 100 条，当前单条编辑表单会保留。

系统按方法全名生成稳定的 JU- 编号，标题取类名和方法名，修订从 1 开始。每条用例采用该方法的全部候选生产类。需要删减关联类时可改用单条录入。已绑定、重名、缺少候选类或不符合目录格式的方法不会进入批量列表。保存时服务端再次扫描同一提交，整批只生成一个目录版本。目录过期或任意方法失效时整批拒绝，请重新加载后复核。

静态关联用于推荐测试，实际覆盖范围需运行测试后结合 JaCoCo 报告确认。运行 `npm run test:registration` 验证导入冲突和原子写入，运行 `npm run test:workflow` 验证浏览器操作。

### 导出离线回归测试报告

在工作台打开运行详情，点击「下载离线回归报告（HTML）」。也可在工作台根目录用命令行导出，文件名需以 .html 结尾，已有文件不会被覆盖。

```powershell
npm run report -- "替换为完整运行编号" "回归测试报告.html"
```

报告可断网阅读，也可用浏览器打印为 PDF。它列出计划、基线、目标和实际执行提交，保留系统推荐与最终选择、人工调整、类依赖路径、关联方法位置和断言结果。按实际数据展示 JaCoCo 覆盖率、基线排序和失败分类。外部 Surefire 的提交号由导入者提供。未入选的用例不参与执行统计，缺少确认计划的历史记录不支持导出。

截图和追踪文件仅列出导出时的可用性，需在原工作台按运行编号查看。报告可能包含项目名称、源码路径、断言值和错误消息，对外分享前请检查内容。运行 `npm run test:report` 验证文本转义、结果来源和本机归档，运行 `npm run test:workflow` 验证下载与断网阅读。

### 导出两次运行的对比报告

打开目标运行的「与其他运行对比」，选定基线后点击「下载离线对比报告（HTML）」。命令行按基线、目标的顺序传入两个不同的运行编号。

```powershell
npm run report -- --compare "基线运行编号" "目标运行编号" "版本对比.html"
```

两次运行需要具有相同归档范围和执行器。报告并列展示提交、计划、用例修订、断言实测值及异常。新增失败表示通过转为失败，已修复表示失败转为通过。若目录、修订、判定规则或已记录的测试源码不再可比，或者存在未入选、缺失、跳过、执行错误等情况，报告会列出不可比较的原因。同一提交的多次运行可以检查稳定性，无法据此推断版本改动引起了失败。

### 检查同一提交的重复运行

打开运行详情中的「同一提交的重复运行」，展开用例查看各次判定和排除原因。点击其他运行编号可以核对原始断言。查询只读取归档，不会执行测试。Agent 可调用只读工具 `repeat_results`，传入 runId 和可选的 caseId。

统计包含当前记录，仅纳入归档范围、执行器数据集和完整提交号相同的运行，按运行编号去重。以当前用例定义为准，沿用两次运行对比的修订、判定规则和源码检查。当前用例未执行或没有通过、失败结论时，不能作为有效参照，请打开有明确结论的记录。其他运行中缺少此用例、未入选、没有结论或定义变化的结果均单列为排除项。

| 分类 | 解释 |
| --- | --- |
| MIXED | 既有通过又有失败，需复核环境、数据及顺序 |
| ALL_FAIL | 至少两次可比结果全部失败，需对照断言判断是否同一错误 |
| ALL_PASS | 至少两次可比结果全部通过 |
| INSUFFICIENT | 可比结果少于两次 |

Surefire 按每条可比用例对应的原始 XML 文件 SHA-256 检查重复。不同导入编号引用相同文件时，优先保留本机 Maven 执行记录。若全部来自外部，计入归档时间最早的一份，时间相同时按运行编号排序。其余重复导入标为 `DUPLICATE_REPORT`，网页列出摘要与计入的运行编号，Agent 返回 fingerprint 和 duplicateOf。独立的本机 Maven 运行即使产出相同文件仍分别计数。不会删除历史记录。

外部报告的提交号由导入者声明。文件摘要只能识别字节完全相同的 XML，修改时间戳或重新排版可能绕过去重，独立生成的相同外部文件也会合并。缺少摘要的旧记录仍按运行编号统计。结果波动只能作为调查线索。运行 `npm run test:comparison` 验证分类和排除规则，运行 `npm run test:web` 检查真实样例的重复失败与通过记录。

### Apache Commons Lang 真实修复实验

实验固定 3 个上游修复提交，取各自第一父提交作基线。每个版本只取 src/main/java 并用 javac 编译生产源码，在独立 JVM 中执行本项目编写的 [6 个检查](fixtures/commons-lang/LangChecks.java)。同时对两个原始 Git 快照运行 JGit 和 JavaParser 分析，比较 7 种选测策略。实验会执行第三方 Java 代码，请在可信环境运行。需已构建分析器、JDK 21 以上、Git、tar 和 Node.js。复验使用 JDK 23。

```powershell
git clone --no-checkout https://github.com/apache/commons-lang.git .local/commons-lang
npm run experiment:lang
npm run test:lang
```

已有包含样本及父提交的仓库时可运行 `npm run experiment:lang -- "仓库路径"`。完整批次位于 .local/experiments/lang-*。每个提交目录保存生产源码、编译结果和 observations.tsv，批次根目录保存检查源码、用例绑定、按问题编号命名的分析报告和 execution.json。test:lang 默认读取最近完成的批次，也可以传入批次编号。它逐项比对 TSV 和观察值，再从分析报告重算指标并写入 metrics.csv。工作台「实验对比」选择「Commons Lang 修复实测」，Agent 使用 list_experiments 的 LANG 批次和 compare_strategies 的 FIXES 口径。

| 问题 | 固定修复提交 | 检查输入 | 判定条件 |
| --- | --- | --- | --- |
| LANG-1848 | [a5e539d](https://github.com/apache/commons-lang/commit/a5e539db7869b7e985eed6e0cdd09883d11569f5) | 两端带空格的 int | 解析为基本类型 int |
| LANG-1844 | [618ab31](https://github.com/apache/commons-lang/commit/618ab31f8e0d306d69ac75459866b213b6efb4fb) | 六字符文本读一位后跳过 Long.MAX_VALUE | 实际跳过剩余 5 位 |
| LANG-1849 | [3d8a53a](https://github.com/apache/commons-lang/commit/3d8a53a41ab739fdac6cab1e82167062f9cb2b77) | 第三个元素为空的列表 | 异常信息中的索引为 2 |

分母只包含当前提交对中由失败转为通过的检查。持续失败、持续通过都不计作本次修复。三条对照检查分别覆盖标准基本类型、字符串去空白和整数转换。样本针对已知修复设计，不能据此推算未知缺陷检出率。上游 JUnit 测试仅做静态发现，实验没有执行上游全套测试。解析器遇到无法确认的重载、类型或调用，会记录源码位置和异常类型，缺少的依赖边可能影响推荐。

#### 首次复验结果

[逐样本指标](fixtures/commons-lang/metrics.csv)和[原始观察值与选测清单](fixtures/commons-lang/execution.json)记录了本次结果。按 3 对提交、每对 6 个检查合计 18 个选测机会，实际执行了前后两侧共 36 次检查。表中缩减率按 1 减选中总数除以 18 计算，未测量耗时节省。

| 策略 | 选中总数 | 命中修复项 | 缩减率 |
| --- | ---: | ---: | ---: |
| 全量 | 18 | 3/3 | 0% |
| 文件匹配 | 4 | 3/3 | 77.8% |
| 直接类匹配 | 3 | 2/3 | 83.3% |
| 目标版三层 | 14 | 3/3 | 22.2% |
| 双版本一层 | 6 | 3/3 | 66.7% |
| 双版本两层 | 11 | 3/3 | 38.9% |
| 双版本三层 | 14 | 3/3 | 22.2% |

LANG-1844 修改了内部类 StrBuilderReader 的 skip。用例绑定外层 StrBuilder，直接类匹配漏选。基线 StrBuilder.java 第 1496 行存在外层到内部类的类型引用，一层传播即可命中。文件匹配也能命中，因为两者位于同一个文件。LANG-1848 中，StringUtils 经 ArrayUtils 关联 ClassUtils，两层传播扩大了复测范围，但 trim 的结果保持不变。每个样本两侧各有 105 条分析诊断，另有一项测试文件变更位于生产图范围外。该小样本中，文件匹配在覆盖所有修复项的策略中选中最少，尚不能证明双版本策略对其他项目也有相同表现。

#### 用上游 JUnit 测试交叉验证

完成 experiment:lang 后，保留生成的 classes 目录，运行 `npm run test:lang-upstream -- lang-XXXXXX`，将占位符替换为实际批次编号。若使用自定义仓库，在编号后追加仓库路径。首次运行从 Maven Central 获取 JUnit Console 1.12.2 和 Pioneer 2.3.0，校验 SHA-256。只在可信批次上运行，脚本会执行上游测试和本地编译产物。

每对版本使用修复提交中的测试源码，编译一次，分别链接父提交和修复提交的生产类。按完整测试类启动 Jupiter，核对 XML 中的执行标识集合、失败方法、跳过数及中止数。日志和 XML 位于批次内的 upstream-* 目录。[实测摘要](fixtures/commons-lang/upstream.json)记录了提交、标识集合摘要和失败实例。

| 修复 | 上游测试类 | 每侧执行次数 | 修复前失败 | 修复后失败 |
| --- | --- | ---: | ---: | ---: |
| LANG-1848 | ClassUtilsTest | 412 | 3 | 0 |
| LANG-1844 | StrBuilderTest | 94 | 1 | 0 |
| LANG-1849 | ValidateTest | 215 | 1 | 0 |

共 721 对执行实例，包含参数化和嵌套测试。LANG-1848 的三次失败是同一方法的三个输入。三个类的结果均支持对应修复，未运行其余上游测试类。这组证据用于交叉验证，不参与前述六个检查的选测指标计算。

在工作台「实验对比」选择 Commons Lang 批次，展开「上游 JUnit 复验」查看执行次数、失败方法、参数化或嵌套实例标识及两侧测试集合摘要。Agent 的 compare_strategies 返回同一份 upstream 数据，即使按 caseId 查询，复验结果仍对应整个测试类。

优先读取批次内最新写入的 upstream-*/results.json。没有本机摘要时会明确标注仓库参考数据（REFERENCE）。读取时会核对问题编号、两侧提交、计数、失败实例和测试集合摘要是否一致。最新摘要校验失败时显示警告，不回退到参考数据。本机记录还会逐份解析六份原始 Jupiter XML，重算执行标识集合摘要并核对失败标识和计数。缺失或不一致时隐藏整批上游证据，选测结果仍可查看。Agent 通过 xmlVerified 区分已核对本机 XML 和仅有参考摘要的情况。重新生成原始 XML 请执行 test:lang-upstream。运行 `node scripts/check-upstream.mjs` 可独立测试异常数据处理。

### 类集成测试排序

重新构建分析器后，在工作台根目录运行以下命令。输出文件必须尚不存在。可将仓库和提交替换为其他带 Git 历史的 Java 项目。

```powershell
npm run integration:order -- .local/commons-lang 3d8a53a41ab739fdac6cab1e82167062f9cb2b77 .local/integration.json
npm run test:integration
```

按类集成时，若 A 依赖 B 且 A 排在 B 前面，计一个尚未集成的有向依赖。目标是尽量减少这类依赖。重复引用按类对合并，忽略自引用，保留一处源码位置。JSON 中 groups 按集成顺序排列，组内依次读取 order，pending 给出仍需处理的依赖、文件和行号。该顺序用于规划类集成，独立于 JUnit 用例执行顺序。

1. 对反图和原图做两次迭代深度优先遍历，得到强连通分量，组间按被依赖方优先排序。
2. 组内最多 12 个类型时，以剩余集合 S 为状态。依次尝试先集成 i，将 i 指向 S 中其他成员的边数加上去掉 i 后的最小代价，取最小值。空集代价为零。状态数随组大小指数增长。
3. 更大的组每步选择对未集成成员依赖最少的类型，同分按全限定名排序。以贪心顺序和字典序分别开始单类插入搜索，取优化后代价较小者。再消去双向依赖，尝试精确求解剩余子图并计算下界。

在上述 Commons Lang 提交上，分析器识别 387 个生产类型和 879 个不同有向依赖，得到 19 个多成员循环组。其中 17 组使用精确算法，另外两组分别含 14 和 96 个类型。全限定名字典序下有 443 个依赖指向后续类型，初始排序后为 134 个，插入优化后为 116 个，相对字典序减少约 73.8%。这是静态图上的计数，不能直接推算实际测试桩数量或节省工时。该快照存在 105 条分析诊断，未解析的引用可能影响排序。

自动验证遍历四节点无自环有向图的全部 4096 种情况，与每张图的 24 种排列穷举最小值核对，并测试 60 节点环、重复引用和订单项目的真实提交。

在已登记项目的推荐计划或计划历史中展开「类集成测试排序」，可切换目标版与基线版。第一次展开按完整 SHA 读取仓库，当前页面按提交缓存结果。历史计划需要原仓库仍可读取相应提交，排序依据当前安装的分析器重新计算。选择「仅循环依赖组」或输入类名筛选，保留匹配组的完整顺序和全局序号。展开分组可查看待处理依赖的方向、引用类型、文件和行号。

Agent 只读工具 `class_integration_order` 接受 projectId 和完整的 sha，返回同一算法的分组、诊断和待处理依赖。不会执行项目代码、调整已确认计划或触发测试。可用 `npm run test:workflow` 检查双向依赖与版本切换，用 `node scripts/check-agent-analysis.mjs` 核对接口对未知项目及非完整提交号的处理。

选择「对比两版循环依赖」可查看进入或退出循环的类型、仅一侧拥有的循环组，以及待处理依赖的变化。Agent 工具 `compare_class_integration` 接受 projectId、baseSha 和 targetSha。循环组按全限定名集合比较，组内排序或组号变化不会影响匹配。两个循环组合并时，即使没有类型进入或退出循环，也会显示合并前后的成员集合。

待处理依赖按有向类对比较，新增项定位到目标源码，不再待处理的项定位到基线源码。排序改变也能使已有依赖变为待处理状态。类型重命名、移动包或解析失败都可能表现为一侧未识别，请结合诊断复核。运行 `node scripts/check-integration-diff.mjs` 验证合并、拆分、源码位置变化及项目隔离。

单版结果中的 links 保存全部有向依赖类对，每对保留一处引用。双版结果把图结构变化和排序影响分别列出。addedLinks、removedLinks 分别表示只在目标图、只在基线图中识别的依赖。待处理状态变化的类对附带 cause、before 和 after，序号从 1 开始。

- TARGET_ONLY 或 BASE_ONLY 表示只在一侧图中识别，另一侧位置为 null。
- ORDER_REVERSED 表示两侧均存在该有向类对，但两类的相对集成次序反转。可核对两端的 fromRank、toRank、文件和行号。

例如原有 A → B，先集成 B 就能满足 A 的依赖。加入 B → A 形成循环后，若顺序改为 A、B，新增的图依赖是 B → A，新增待处理项却是原来的 A → B。单纯移动引用行号不会改变上述分类。

#### 追溯待处理依赖的循环路径

在单版排序中展开循环组，再展开一条待处理依赖 A → B。工作台展示从 B 回到 A 的最短有向路径，逐条标注引用类型、文件和行号。命令行 JSON 和 Agent 的 pending 项包含 returnPath。拼接原依赖和 returnPath 即得到包含该依赖的最短闭环。算法在同一强连通分量内从 B 广度优先搜索，共享起点的查询复用前驱树，多条最短路径按类型全限定名顺序取第一条。

在 Commons Lang 提交 3d8a53a41ab739fdac6cab1e82167062f9cb2b77 初始排序的 134 条待处理依赖中，最短闭环长度 2 至 7 的数量依次为 108、15、5、4、1、1。按待处理依赖逐条计数，多个依赖可能属于同一闭环。静态类型引用不保证运行时调用。测试使用 Floyd–Warshall 独立核对全部四节点图中的最短距离，并逐边验证路径连续性。

#### 大循环组插入优化

超过 12 个类型的组采用两个初始顺序，每轮按各自初始顺序遍历类型，尝试将当前类型插入组内所有位置。向后跨过一个类型时，若当前类型引用它，代价减一，若它引用当前类型，代价加一。向前移动时符号相反，双向引用相互抵消。每次只接受代价严格下降的最佳位置。整轮没有改进时结束，最多 16 轮。每轮扫描的时间复杂度为 O(n²)。

previousCost 是各大组取两个初始顺序中较优者后，加上小组精确代价的总和。insertionCost 是插入优化后总和，cost 是消去双向依赖并复核后的最终总和。组内 seed、initial、moves、final 和 converged 记录获选方案的起点、起始代价、移动次数、最终代价和是否达到单类插入局部最优。

[Commons Lang 实测摘要](fixtures/commons-lang/integration.json)中，两次提取的 879 条有向依赖一致。96 个类型的组从 90 条降为 72 条，14 个类型的组保持 15 条。全图从 134 条降为 116 条，相对初始排序减少 13.4%。插入优化阶段 108 条待处理依赖的最短闭环长度为 2，另外 8 条为 3。测试还使用固定种子生成 50 个带环图，检查代价没有上升，并逐一枚举所有单类移动核对局部最优。这些样本的改善幅度不代表其他项目。

#### 双向依赖消去与成本下界

对于一对互相引用的类型，无论先集成哪一方，两条有向边中恰有一条指向后续类型。计入 1 单位固定成本后，可同时移去两条边。只在求解阶段消去，最终报告仍用完整图计算待处理依赖和闭环。该推理要求每个不同有向类对的成本均为 1。

对超过 12 个类型的循环组，在消去双向依赖后重新分解强连通分量。分量之间按供应方优先排序，不产生额外成本。剩余分量至多 16 个类型时用子集动态规划求精确最小值。更大分量至少包含一个有向环，暂计下界 1。组内全部分量都能精确求解时，将精确结果与插入优化比较，仅在成本下降时替换原顺序。否则保留启发式结果。全图下界 lowerBound 等于各组下界之和。gap 等于最终成本减去下界，为零时证明当前图上已达到最小成本，非零时仅表示潜在改进的上限。

Commons Lang 的 96 类型组含 64 对双向依赖，消去后剩余 16、3、9 个类型的三个循环组，精确成本分别为 4、1、2。因此该组下界为 71，较插入优化再减少 1。另一个 14 类型组的 15 对双向依赖全部计入固定成本，其余小组精确成本合计 29。全图下界与实际排序成本均为 115，较字典序 443 减少 74.0%。这是对提取到的 879 个有向类对的证明，未覆盖解析失败或动态加载产生的依赖。验证中还将 4096 张四节点图分别扩展为 13 节点强连通图，加入固定成本为 12 的双向星形结构，逐一核对扩展图最优值等于原图穷举最小值加 12。

### 离线复核类集成顺序的最优性

在项目根目录运行以下命令。第一条仅依赖 Node.js，第二条还检查证书损坏和四个类的全部 4096 种无自环有向图。第三条演示如何从 integration:order 的完整输出生成新证书，目标文件必须尚不存在。

```sh
npm run integration:proof -- fixtures/commons-lang/integration-proof.json
npm run test:integration-proof
npm run integration:proof -- snapshot.json new-proof.json
```

证书按候选顺序从 0 开始给类编号。有向边从依赖方指向被依赖方，编号较小的类依赖编号较大的类时成本加一。每个有向环至少贡献一次成本，因为沿环不可能一直走向更小的编号。只要各环不共用有向边，就能将这些下界相加。

Commons Lang 样本包含 387 个类和 879 条边。证书列出 108 个二元环、3 个三元环和 4 个四元环，共给出 115 的下界。候选顺序实际成本也为 115，因此在该图的单位边成本模型下达到最优。这里按环逐个计数，多个环可以属于同一个强连通分量。

验证器独立检查证书内部的图和顺序。源码版本及抽取完整性需另外核对，样本仍有 105 条分析诊断。其他图若出现正差距，仅说明当前贪心选环未能证明最优。

### 跨项目复现实验

构建分析器后，排序命令的最后一个可选参数指定单个 Maven 模块目录。默认扫描仓库根目录的 src/main/java。指定模块时只统计该模块内部依赖，保留从仓库根目录起算的源码路径。未识别到类型时命令会报错。

```sh
git clone --depth 1 --branch gson-parent-2.11.0 https://github.com/google/gson.git .local/gson-211
npm run integration:order -- .local/gson-211 828a97be0f8d58108b140b77df8dc76b657f4a87 .local/gson-order.json gson
npm run integration:proof -- .local/gson-order.json .local/gson-proof.json
npm run integration:proof -- fixtures/gson/integration-proof.json
```

| 样本 | 类型 | 依赖 | 字典序 | 初始启发式 | 插入优化 | 最终成本 | 独立下界 | 诊断数 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Commons Lang | 387 | 879 | 443 | 134 | 116 | 115 | 115 | 105 |
| Gson 2.11.0 核心模块 | 104 | 438 | 214 | 42 | 32 | 32 | 32 | 34 |

Gson 在插入优化阶段已达到下界，后续求解没有进一步降低成本。两个样本的最优性均限于已抽取的图。诊断中包括无法解析的方法调用，实际项目可能存在未计入的依赖。尚不能据此推断其他项目的优化幅度或实际测试耗时。

### 网页与 Agent 选择集成排序模块

在已生成计划的「类集成测试排序」中输入模块目录，例如 gson 或 libs/core，按回车或点击「应用模块」。结果上方会显示实际分析的源码目录。清空输入并再次应用即可返回仓库根目录。「对比两版循环依赖」会对两个提交使用同一目录，两版都需能识别 Java 类型。模块选择只影响类集成分析，原计划与用例执行范围保持不变。

MCP 的 class_integration_order 和 compare_class_integration 接受可选字符串 module。以下为已登记项目 gson 的单版工具参数。目录相对于登记仓库，使用正斜杠分隔，无需附加 src/main/java。

```json
{
  "projectId": "gson",
  "sha": "828a97be0f8d58108b140b77df8dc76b657f4a87",
  "module": "gson"
}
```

### 命令行按模块分析代码变更和测试推荐

Java 分析器接受可选的模块目录。比较两版时将目录放在最大传播深度之后，单独发现 JUnit 方法时放在提交号之后。下面以 libs/core 为例。

```sh
java -jar target/version-regression.jar repo base target catalog.json 3 libs/core
java -jar target/version-regression.jar --junit repo target libs/core
npm run test:module-analysis
```

两版使用相同模块目录，报告的 module 字段记录该目录。文件路径仍从仓库根目录起算。比较范围限于模块目录下的文件，移出视为删除，移入视为新增。生产类、JUnit 方法和服务提供者配置均从该模块提取。允许单侧缺少模块以分析整体新增或删除，两侧都没有可识别类型时拒绝生成模块报告。

请使用与模块匹配的测试目录。类型绑定依赖全限定类名，跨模块同名类不能通过类名区分。此命令仅生成静态推荐，不运行 Maven，也不跟踪其他模块的调用方。

### 从模块推荐计划到 Maven 回归验证

在网页「新建分析」的「分析模块」填写 libs/order，或向 MCP 工具 analyze_versions 传入 module 参数。留空沿用仓库根目录。分析范围随快照、草稿、确认计划和基线排序计划保存。类集成排序默认打开计划模块，单独切换排序目录不会修改计划。测试目录仍按登记项目管理，同名类建议使用各自的项目编号和目录。

确认后可使用原有 maven:plan 命令。程序在独立检出树的计划模块目录内调用 Maven，读取该模块的 Surefire 报告和 JaCoCo 数据。要求该目录含可独立构建的 pom.xml，依赖其他模块时需预先准备依赖。仅对可信源码执行构建。根目录订单浏览器执行器不会接收子模块计划。

运行 npm run test:module-plan 可验证完整流程。需先构建 Java 分析器并准备 Maven、订单示例依赖和 JaCoCo。测试在临时仓库生成 libs/order 模块，核对源码差异和 JUnit 方法，运行两个基线用例并按覆盖率排序，再验证目标版只有舍入用例失败且命中变更行。预期缺陷由脚本断言，整个验证成功时退出码为零。

### 按模块扫描 JUnit 用例

在用例管理的「测试模块目录」输入相对路径，例如 libs/core，再选择完整提交 SHA 并扫描。留空时扫描根目录。切换模块或提交会清除扫描结果和待导入选择。MCP 工具 catalog_junit 同样支持可选的 module 字段。

网页导入时会携带扫描返回的 scanId。服务重新读取指定提交，核对项目、模块、目录版本及候选方法。直接调用 POST /api/catalog-import 时需将 GET /api/catalog-tests 返回的 scanId 与原有参数一并提交，选择了模块时还需传回相同的 module。

扫描范围只决定读取哪些源码。用例目录仍由整个登记项目共享，已绑定的同名 JUnit 选择器不能重复导入。若不同模块需要分别绑定相同选择器，请使用不同的项目编号和目录。

### 从提交发现 Java 模块

新建分析时填写目标版本，点击「查找版本模块」。用例管理中填写测试源码提交，点击「从测试提交查找模块」。选择结果会填入目录，选择根目录会清空输入框。切换版本后请重新查询。同时填写基线版本即可从两版目录的并集中选择，包括目标版已移除的模块。

MCP 工具 list_java_modules 接收 projectId、revision 和可选的 base，返回解析后的提交 SHA、modules 和 unsupported。模块名为空字符串表示根目录。javaFiles 和 testFiles 分别统计 src/main/java 和 src/test/java 下的普通 Java 文件，pom 表示同级存在普通 pom.xml 文件。登记预览也会列出 HEAD 的模块清单。

清单来自 Git 提交树，忽略未提交文件和符号链接。仅测试目录也会列出。文件数与解析后的类型数分别统计，存在 pom.xml 并不能保证模块可独立构建。运行 npm run test:module-inventory 可复核路径识别规则。

提供基线后，网页用箭头显示两版生产和测试文件数，选择目录可分别查看新增、修改、删除数量。MCP 响应包含 baseSha，各行的 base 保存旧版文件数和构建文件状态，production 和 tests 分别返回 added、modified、deleted、total，pomChanged 表示模块自身的 pom.xml 是否变化。

模块状态依据标准 Java 文件、生产和测试资源及同级 pom.xml 判断。ADDED 和 DELETED 代表 Java 源码目录出现或消失，MODIFIED 表示有文件内容或路径变化，UNCHANGED 表示上述范围内无变化。重命名计为一次删除和一次新增。父模块配置和其他目录的变更不会反映在此清单中。仅含测试的目录可用于测试扫描，两版均无生产类型时无法生成模块推荐计划。

跨版本清单还会对每个已识别的 Java 目录比较 src/main/resources 和 src/test/resources。resources.production 和 resources.tests 分别统计资源文件的增删改，resources.services 单独列出生产资源中 META-INF/services 直属文件的路径和变化类型。这些配置已计入生产资源总数。清单只比较文件内容和路径，是否改变服务绑定需结合推荐计划中的服务解析结果判断。

仅有资源而两版均没有标准 Java 文件的目录不会单独成组。资源内嵌的示例工程按资源统计。普通配置、测试数据的变动会提示复核，无法据此直接判断受影响的 Java 类型。

### 由资源读取位置推荐回归测试

当生产资源发生变更时，分析器检查两版源码中能够解析到 java.lang.Class 或 java.lang.ClassLoader 的 getResource 和 getResourceAsStream 调用。支持字符串字面量、括号、字符串加法拼接，以及能解析到源码的 static final 字段和 final 局部变量。Class 支持以斜杠开头的绝对路径，以及通过类字面量指定的包相对路径。ClassLoader 使用类路径根目录下的资源名。匹配范围限于当前模块的 src/main/resources，META-INF/services 继续使用服务绑定分析。

命中的读取类参与两版反向依赖传播。分析结果中的 resourceChanges 列出版本、读取类、资源路径和 Java 源码行，网页在审核计划时展示这些位置。求值仅跟踪上述表达式，每次最多处理 128 个表达式节点，结果上限为 4096 个字符。遇到循环引用、可变变量、运行时方法或超出上限时，分析器记录 Unresolved resource path 及源码行。运行时路径、框架配置注入和未匹配的资源仍需人工核查。资源内容不会写入读取证据。

运行 npm run test:resource-plan 可复现实验，环境要求与 test:module-plan 相同。临时订单仓库用常量拼接出 stock.txt，两个版本仅将该文件中的库存值从 12 改为 11。未识别读取关系时没有推荐。加入读取关系后，库存服务和间接调用它的订单服务器分别关联库存、折扣用例。基线两条均通过，目标版库存断言预期 12、实际 11，折扣用例仍通过。这是人为注入的配置缺陷，说明静态推荐的影响范围可能包含行为未改变的用例。

npm run test:module-analysis 还会检查模块内资源的新增和删除、动态路径以及自定义同名方法。

### 真实修复回放 LANG-1852

[Apache Commons Lang 上游修复](https://github.com/apache/commons-lang/commit/58a253f05815a7420f434d210e5148274fe97e94) 统一了 DiffBuilder 对空字段名的检查。基线为其父提交 5cf3a0b6aa247ade624a5df0735b3b0f40c5d661。实验从修复版 DiffBuilderTest 自动发现并绑定 45 个方法，在查看运行结果之前生成推荐。基线版和修复版测试各编译一次，各自分别加载两版生产类执行完整测试类，通过 JUnit 唯一标识集合的 SHA-256 核对测试集合。

| 策略 | 入选方法 | 命中修复 | 召回率 | 精确率 | 数量减少 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 全部方法 | 45 | 6 | 100% | 13.33% | 0% |
| 文件级 | 18 | 6 | 100% | 33.33% | 60% |
| 双版本三层传播 | 18 | 6 | 100% | 33.33% | 60% |

基线 39 条通过、6 条失败，修复版 45 条全部通过。6 条失败均来自修复提交新增的方法。该样本验证了对修复版回归测试的选择能力。独立执行旧版测试的四组对照见下文。文件级和双版本策略在该测试类中选择相同，数量减少比例不能直接换算为执行耗时。

运行 npm run test:lang-1852 离线复核 fixtures/commons-lang/lang-1852.json 的方法身份、失败集合和主要指标。完整回放需先构建分析器，在 .local/tools 准备 JUnit Platform Console Standalone 1.12.2 和 JUnit Pioneer 2.3.0，脚本会校验依赖摘要。运行 npm run experiment:lang-1852 -- .local/commons-lang，仓库需包含上述两个提交。完整分析、JUnit XML 和控制台日志保存在本次新建的 .local/lang1852-* 目录。仅对可信上游代码执行回放。

### 答辩演示真实修复回放

安装工作台依赖后运行 npm start，打开「实验对比」，在实验批次中选「真实修复回放 · LANG-1852 · 内置样本」。页面读取仓库中的实验记录，无需下载上游仓库或现场编译。服务先核对提交、测试集合摘要、失败标识和展示指标。页面展示已保存的结果，重新执行上游测试请使用 experiment:lang-1852。

1. 查看全量、文件映射和双版本三层的入选数量，确认后两种策略选中的方法相同。
2. 将「测试方法来源」切到基线已有同名方法。39 个方法中没有失败转通过记录，召回率显示为横线。同名只代表方法标识存在，不能据此认定两版测试源码相同。
3. 切到修复提交新增方法，查看 6 条失败转通过记录。此时两种筛选策略都保留全部方法，数量减少比例为零。
4. 在「明细推荐策略」中切换全量、文件映射或双版本三层，再用「查看方法范围」筛选入选或未选明细。两个筛选仅改变清单，图表始终按第一个筛选框选定的测试来源计算。

运行 npm run test:replay-ui 可以单独验证回放交互和窄屏布局，需要 Playwright 可用浏览器。npm run test:lab 同时验证本机已有的其他实验批次。

### 通过 MCP 查询历史修复回放

只读工具 inspect_repair_replay 使用与工作台相同的 LANG-1852 参考记录和计算逻辑。省略参数时返回全体 45 个方法的三组策略指标，以及 6 个失败转通过的方法。source 为 REFERENCE，不会触发新测试。

| 参数 | 选项 | 作用 |
| --- | --- | --- |
| cohort | all、old、added | 全部、基线已有同名方法、修复提交新增方法，决定统计范围 |
| strategy | dual3、file、full | 双版本三层、文件映射、全量，决定明细中的 selected |
| filter | failed、selected、excluded、all | 仅影响返回的明细行 |

例如，查询文件映射在基线已有方法中未选的用例时传入以下参数。

```json
{"cohort":"old","strategy":"file","filter":"excluded"}
```

返回 total 为 39，rows 有 27 条。三种策略的 recall 均为 null，因为这 39 个方法中没有失败转通过的记录。fullTestSetHash 始终对应完整执行集合。方法身份只按名称匹配，不能据此断言旧版测试代码未发生变化。

### LANG-1852 测试源码与生产代码交叉验证

| 测试源码 | 修复前生产代码 | 修复后生产代码 |
| --- | --- | --- |
| 基线版 DiffBuilderTest | 39 通过，0 失败 | 39 通过，0 失败 |
| 修复版 DiffBuilderTest | 39 通过，6 失败 | 45 通过，0 失败 |

每套测试从对应提交单独提取，使用同一提交的生产类编译，再分别加载两版生产类。四组均执行完整测试类。每一行两次执行的测试标识集合必须相同，测试类源码摘要和运行记录保存在 fixtures/commons-lang/lang-1852-matrix.json。完整回放的 matrix 子目录按测试提交、生产提交分层保存控制台日志和 XML。

基线版测试没有检测出该缺陷，新增测试使其可被观察到。这个结论限于该测试类和提交对。工作台「完整测试对照」及 MCP inspect_repair_replay 的 matrix 字段固定展示四次完整执行。下方策略筛选及 MCP 的 cohort 始终使用修复版测试，old 表示从修复版中筛出基线已有的同名方法。

### 导出 LANG-1852 离线报告

在「实验对比」选择「真实修复回放」，点击「下载完整离线报告」。命令行也可运行 npm run report -- --lang-1852 LANG-1852.html，目标文件必须尚不存在。两种方式均在导出前验证内置实验记录，无需启动 Maven。

报告固定包含全部四组执行结果、三个测试来源下的策略指标、45 个方法的入选与失败情况、提交号及 SHA-256 摘要。页面筛选不裁剪导出内容。文件内嵌打印样式，可断网打开并通过浏览器打印。npm run test:replay-ui 会验证下载内容与命令行渲染一致，并在离线浏览器环境检查方法清单和窄屏布局。

### 在工作台复核类集成实验

运行 npm start，进入「实验对比」，选择「类集成排序 · Commons Lang 与 Gson」。工作台直接从仓库内的两份证书重建依赖图，重新运行排序算法并核对完整类型顺序、各阶段成本及独立下界。无需本地上游仓库。原始诊断数量取自实验记录，现场复核不重新提取源码。

两个项目分别以自身的字典序成本为满格。选择项目和证明环，查看环上各类在最终顺序中的编号。箭头从依赖方指向被依赖方。橙色行的目标编号更大，表示集成当前类时该依赖还没有就绪。每个证明环都有且仅有一条这样的边，环之间不共用有向边，因此两张图的下界分别为 115 和 32。循环组按强连通分量统计，数量与证明环不同。

MCP 只读工具 inspect_integration_benchmark 默认返回两组汇总。传入 {"project":"gson","cycle":32} 可复核 Gson 第 32 个环。project 可取 commons-lang 或 gson，cycle 使用网页展示的编号，从 1 开始。网页按环长度降序展示，保留证书原编号。

运行 npm run test:integration-proof 复核成本、顺序和证书。npm run test:replay-ui 验证网页切换及窄屏布局。

### 离线复核类集成排序

在「实验对比」选择「类集成排序」，点击「下载排序报告与完整依赖表」。命令行可运行 npm run report -- --integration integration-order.html，使用新的输出路径。两种方式均核验保存的依赖图后生成独立 HTML，不需要联网。

报告首页汇总成本和适用范围。附录按工作台编号列出证明环及完整依赖表。每个编号均指向同一项目中的类型，带加号的目标表示当前类型依赖了排在后面的类型。可按行比较编号，累计目标编号大于当前编号的边数，再与证明环数量核对。浏览器测试会从下载的表格独立计数，并检查每个环首尾相接、有向边存在且不重复使用。

### 订单浏览器回归演示

在只读演示或单文件演示中选择“03　浏览器回归”。四轮 Playwright 记录来自人为注入舍入错误的订单样例。展开调用链可查看服务端实测路径。运行 `npm run demo:browser -- --snapshot` 可在验证通过后更新 `fixtures/browser-replay.json`，再用 `npm run export:demo -- demo-new.html` 生成新的离线文件。

选择“下载订单回归报告”可保存独立 HTML，打印四轮测试的 16 条断言。导出前会检查各阶段的用例、金额、状态和调用链。此检查只验证数据与样例预期一致，重新执行实验请使用 `npm run demo:browser`。

### Agent 与模型的边界

本仓库通过 `scripts/agent.mjs` 在标准输入输出上提供 MCP 工具。模型由外部客户端选择，项目没有内置 GPT 或模型密钥。可用只读工具 `inspect_browser_replay` 查询订单样例的实测快照，传入 `{"caseId":"TC-ROUND"}` 查看四阶段断言、相邻阶段变化及接口金额偏差（分）。省略参数会同时返回普通订单对照组。该查询不会启动浏览器或调用模型。

### 本机模型实验问答

在运行工作台的电脑上启动可信的本地模型服务，要求支持 POST `/v1/chat/completions` 和非流式 `choices[0].message.content` 回复。在项目根目录用 PowerShell 设置当前会话，模型名称替换为服务已加载的名称。

```powershell
$env:VR_LOCAL_MODEL = '本机模型名称'
$env:VR_LOCAL_PORT = '11434'
npm run ask -- "订单缺陷复测多收了几分钱，修复后是否恢复？"
npm run ask -- "LANG-1852 的旧测试能发现这个错误吗？"
npm run ask -- "类集成排序实验的成本下界是多少？"
```

未设置模型名称时保持关闭。每次提问最多发起两次模型请求，固定连接 127.0.0.1，默认端口 11434，拒绝重定向。第一次由模型选择一个内置实验，第二次将问题和该实验的 MCP 参考记录提供给模型解读。请确认本机服务不会转发敏感内容。模型只能选择三个内置只读查询，不能指定工具参数、运行测试或修改计划。

结果包含模型名称、实际调用的工具、模型回复和原始证据。请核对 evidence 后再引用结论。若模型首轮回复带有额外说明，程序会拒绝选择工具。`npm run test:ask` 用模拟模型服务与真实 MCP 子进程测试通信流程，不能衡量模型的理解或推理能力。
