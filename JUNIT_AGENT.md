# 按需查询源码的 JUnit Agent

## 从工作台开始

在 [原有安装步骤](JUNIT_LIFECYCLE.md) 基础上，用 JDK 21 或更高版本重新打包分析器。安装 Apache Maven 3.9.11 到 `.local/tools/apache-maven-3.9.11`。执行器使用该目录的 Maven 启动库，离线仓库固定为 `.local/m2`，运行前需准备项目依赖、编译插件和 Surefire 提供程序。私有库和需要联网的构建请先在可信环境完成依赖准备。核对 `JAVA_HOME` 和 `DEEPSEEK_API_KEY`。

```powershell
npm ci
& .\.local\tools\apache-maven-3.9.11\bin\mvn.cmd "-Dmaven.repo.local=$PWD\.local\m2" package
npm run junit:setup
npm start
```

1. 进入「JUnit 回归」，选择已登记的项目、基线、目标和 Maven 模块，点击「分析变更并匹配测试」。
2. 在第 3 步的「Agent · 完整 JUnit 文件」点击「检查 Maven 项目」。核对两个提交、变更范围及源码目录。输入问题描述或预期行为，可直接写希望测试的业务入口。新入口无需填写对象构造、输入范围和预期表达式。
3. 确认所选模块两侧生产 Java 允许外发后生成。工作台显示请求记录、查询路径、风险依据与完整源码，可下载 `AgentRegressionTest.java`。模型可以自行选择 import、构造器、辅助函数、Mock、生命周期方法及断言。
4. 检查源码、两个提交及其构建配置后，授权执行。各版本从 Git 原始文件创建不同临时目录，每侧最多两次原生 Maven test。第一轮记录 JaCoCo，第二轮不挂探针，核对 Surefire 方法身份与结果。项目自身测试也可能参与编译，按测试类名限定执行。生产仓库不写入新测试。
5. 记录 PASS、REGRESSION、RECOVERED、BOTH_FAIL 或 INCONCLUSIVE，核对失败原因和覆盖缺口。测试编译失败可提供诊断重新生成。稳定运行且有覆盖缺口时可追加方法。反馈最多三轮，未增加覆盖时停止。每次反馈和新版执行均单独审批。
6. 在「AI 自主审查」或「JUnit 回归」的 Agent 结果区确认整组测试入库。两侧复测需稳定并有变更行命中，跳过、运行异常和双侧失败会阻止入库。出现新增回归时，需单独确认保留失败用例。
7. 将本次目标提交作为下一次基线，在同一项目和模块中分析新目标。检查 Maven 后，若变更影响到已关联的类，可选择已入库测试，核对原规则，重新审阅并授权执行。复用保留完整测试文件，不调用模型。续存沿用原用例编号。

**授权边界**。按需查询只读指定提交、所选模块生产 Java，不接受模型传入任意路径、命令或 URL。每轮最多 6 个模型请求，单次业务 JSON 20,000 字节，查询结果累计 48,000 字节。系统提示词和回复另计。敏感信息检测只能辅助筛查。生成代码和 Maven 插件使用本机权限，临时目录和 Maven 离线模式都不提供安全沙箱。请勿授权不可信构建。模型原始回复和方案记录在本机归档目录，注意访问权限。

## 架构与限制

- 参考 [ChatUniTest 的上下文提取与验证流程](https://arxiv.org/abs/2305.04764)，[Agent](scripts/java-agent.mjs) 自主发出 find、graph 和 source 查询。每个提交独立建立 [JavaSnapshot 索引](src/main/java/edu/graduation/regression/AgentIndex.java)，复用方法调用边、类依赖、集成顺序和循环待处理边。工程模式给出双侧变更方法及范围，模型可分别查看对应源码。未解析调用和静态依赖不能证明真实运行路径。
- JavaParser 检查文件结构、测试名和常见断言或验证调用。每个文件一个顶级 AgentRegressionTest，1–20 个普通测试，最多 16,000 字符。支持 Jupiter 的 `@TempDir Path/File`、`TestInfo` 和 `TestReporter`。对同名辅助方法按参数数量和符号解析结果匹配，无法确定的重载不作断言证据。断言的业务依据仍需人工核对。
- [执行器](scripts/agent-maven.mjs) 使用提交中的 Maven POM，子模块用 `-pl` 和 `-am`。未适配所有自定义 Surefire 报告目录、插件、JDK、符号链接或 Git 子模块。当前通过 argLine 注入 JaCoCo，定制 Surefire 的项目需核实其兼容性。比较的是逐测试断言状态与异常信息，不记录任意运行时对象差异。变更覆盖按版本合计，最多处理每侧 80 个变更方法，不能推断单条测试独立贡献。
- 借鉴 [Meta 的生成后验证思路](https://arxiv.org/abs/2402.09171)，区分构建成功、稳定执行、行为差异和覆盖增益。Agent 在用例目录中以 `JA-` 编号保存整组关联，源码和执行证据保留在对应本地归档。请一并保存归档、用例目录和 Git 历史。原结构化测试的入库和复用操作保持不变。

## 真实 Java 缺陷盲测

按 [SWT-Bench 的问题复现思路](https://swtbench.com/) 选择 [Defects4J](https://github.com/rjust/defects4j) 的 Java 任务。使用其 [Csv](https://github.com/rjust/defects4j/blob/8c16da8230843cdc918eaf4ddb449637f02b83c6/framework/projects/Csv/active-bugs.csv) 与 [Cli](https://github.com/rjust/defects4j/blob/8c16da8230843cdc918eaf4ddb449637f02b83c6/framework/projects/Cli/active-bugs.csv) 元数据中各自最后两项。先固定[实验协议](JUNIT_AGENT_PROTOCOL.md)、[任务与问题摘要](fixtures/java-agent/cases.json)和[实现清单](junit-agent-freeze.json)。生成阶段只有问题摘要、统一构建信息、缺陷版生产源码和该版本的静态索引。没有上游测试、提交消息、修复差异或目标版本。四份结果[全部封存](fixtures/java-agent/sealed.json)后才读取修复版评分，不根据结果重选样本、改写候选或追加模型请求。

| 任务 | 请求 | 结果 | 解释 |
| --- | ---: | --- | --- |
| [Csv-15](https://issues.apache.org/jira/browse/CSV-219) | 4 | [双侧失败](fixtures/java-agent/Csv-15/score.json) | [测试](fixtures/java-agent/Csv-15/AgentRegressionTest.java) 发现首列引号差异，却为返回字符串额外要求换行。4/4 个可定位变更行命中仍未通过。 |
| [Csv-16](https://issues.apache.org/jira/browse/CSV-224) | 5 | [失败 → 通过](fixtures/java-agent/Csv-16/score.json) | [测试](fixtures/java-agent/Csv-16/AgentRegressionTest.java) 先调用 hasNext 再换迭代器，旧版跳过首行，修复后读到首行。变更行 13/22。 |
| [Cli-39](https://issues.apache.org/jira/browse/CLI-274) | 6 | [校验拒绝](fixtures/java-agent/Cli-39/candidate.json) | [最后一份回复](fixtures/java-agent/Cli-39/model-traces/8ee5dad9e98210b316acf72027e4b9b789965b34dfb1f5366da6c48e7cc34434.json) 含有效的 Jupiter @TempDir 参数，校验器限定无参，且误报为缺少断言。未进入编译，计失败。 |
| [Cli-40](https://issues.apache.org/jira/browse/CLI-282) | 6 | [失败 → 通过](fixtures/java-agent/Cli-40/score.json) | [测试](fixtures/java-agent/Cli-40/AgentRegressionTest.java) 用 assertThrows 验证不支持的类型应抛出 ParseException。变更行 2/2。 |

共 21 次 DeepSeek 请求，服务返回合计 78,751 tokens。4 题中 3 份通过结构检查、双侧编译和稳定性检查，2 题满足旧版失败且修复版全通过。计分分母为 4。所用 JDK 23、编译 release 17、[统一 Maven POM](fixtures/java-agent/pom.xml)、Jupiter 5.11.4 和 Surefire 3.2.5。生产源码目录树与 Defects4J 指定的原始上游提交一致。评测不运行历史项目自身插件或官方 Defects4J 脚本。四题抽样不能推断通用成功率，也不能排除模型曾见过公开问题。

## 复核与重做

```powershell
npm run test:junit-freeze
node scripts/check-agent-study.mjs
npm run test:junit-agent
```

离线检查会对照封存摘要、模型回复、方法身份、两次 Surefire 记录和评分。保留本机原仓库时加 `--original` 可复查 Git 树、单提交历史和查询证据。指标来自留存的解析记录，无法仅凭记录证明模型身份。真实开发验证使用离线模拟模型与真实 Maven、JUnit 和 JaCoCo，工作台在 Edge 里从[首轮 2/4](fixtures/java-agent/ui-0.png)升到[补测后 4/4](fixtures/java-agent/ui-1.png)，不计入盲测。将最后一条命令打印的开发仓库路径传给以下验证脚本。

```powershell
$env:PLAYWRIGHT_CHANNEL='msedge'
node scripts/check-agent-ui.mjs <开发仓库路径>
node scripts/check-agent-repair.mjs <开发仓库路径>
```

重新生成会付费，须使用新的实验目录或新工作区，保留旧封存。将两个公开仓库 apache/commons-csv 和 apache/commons-cli 以 git clone --no-checkout 放到 `.local/junit-agent-study/Csv` 和 `Cli`，将上述两份 active-bugs.csv 分别存为同级 Csv.csv 和 Cli.csv。在确认外发权限后执行 `node scripts/agent-study.mjs generate --allow-remote`。逐份审核 candidate.json 后执行 `node scripts/agent-study.mjs score <封存摘要>`。新结果保存在本地实验目录，不覆盖仓库中的历史证据。
