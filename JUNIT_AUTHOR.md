# AI 编写 Java、修复编译错误与按实测分支补测

## 操作

1. 按[环境准备](JUNIT_LIFECYCLE.md)安装，配置 DeepSeek 并登记本地仓库。在「JUnit 回归」选择两个提交，分析变更并选择一个入口。
2. 第 4 步核对对象结构、取值范围、依赖、预期表达式与依据。勾选「AI 直接编写 Java 测试方法」，默认选用 8 KiB，也可选择 4 或 16 KiB。检查规则后展开实际发送的数据，确认适合外发，再分别允许源码和付费调用。原有本地生成和基础模式仍可用。
3. 第 5 步核对真实 Java、模型风险说明和本地计算的预期值。在第 6 步可单独打开 AI 修复，再点「仅预检与修复」或「一键编译、修复并执行」。模型修改过的测试和新增的依赖需要重新审核才能执行。
4. 第 7 步查看两侧的变更行、受影响分支与断言结果。仍有可测缺口时，授权「按实测缺口补测」，审核追加后的整组源码并重新执行。界面展示相对上轮的净增量和停止原因。第 8 步按原规则审核入库，后续版本可沿用审核过的测试和预期。

## 三项能力和边界

- [生成和校验](scripts/junit-author.mjs)支持真正的 Jupiter 方法体。模型选输入、局部变量、嵌套构造、静态工厂、setter、Mockito 存根、被测调用及返回属性读取。校验器解析受支持的 Java 子集，逐个匹配输入、对象绑定、Mock 和调用，要求末句为 `assertEquals(EXPECTED, 实际调用)`。本机根据独立规则填预期、提供类外壳、Spring 容器和 Mock 实例。输入域、对象结构和判据仍需核对。尚不支持任意 Java 语法、异常断言、完整 Boot 启动或数据库事务。
- [编译修复](scripts/junit-feedback.mjs)先双侧隔离编译，必要时尝试本地唯一依赖。开启反馈时仅提取生成测试的 javac 错误，过滤路径并限制长度，附模型先前编写的方法和预览过的上下文。每次预检最多两次模型修复，保持名称、顺序、输入和独立判据。源码未变化、缺少可反馈的诊断或校验失败时停止。生产代码本身编译失败不自动改写。执行仍使用本机权限。
- [补测](scripts/junit-feedback.mjs)从 JaCoCo 的源文件、方法和变更区间提取每行命中与未命中分支数，兼顾没执行的变更行。每轮向模型提供最多 12 个缺口和已有输入，追加最多 2 个不重复方法，最多 3 轮、整组 24 条。未稳定执行、统计范围变化、无增益、输入耗尽等情况会停止。一轮用例执行后由用户决定是否继续，审批不会跨源码沿用。
- 预算限制每次序列化业务载荷的 UTF-8 字节数，系统提示词、一次格式纠正的校验提示和回复另计。首稿与每轮补测各允许一次格式纠正。独立预期表达式、需求依据和断言失败文本均不参与模型请求。预检的模型反馈只在工作台单独授权，MCP 的预检维持本地模式。
- 分支数按基线和目标分别采集后相加。JaCoCo 行计数不能直接说明哪个真假方向未走，也不能归因到单个用例。此处增量比较两轮生成组，未加入项目已有测试。未知或裁剪项会提示。原来的变更行入库门槛仍保留，入库不要求分支全覆盖。

## 陌生仓库真实历史缺陷

先固定[验收约定](JUNIT_AUTHOR_PROTOCOL.md)并[冻结 125 个文件](junit-author-freeze.json)，随后从此前未用过的两个仓库筛选可表达独立判据的生产方法。直接使用原仓库修复提交和第一父提交，无人工变异。只读取生产代码、提交说明和构建信息，空用例库，不检出或运行上游测试。先固定输入域和预期，再查看模型回复。每侧编译后执行两次，首轮采集 JaCoCo。三次 DeepSeek 请求均首答通过且双侧编译成功。

| 真实修复 | 生成与执行 | 双版本变更分支 | 证据 |
| --- | --- | --- | --- |
| [semver4j 比较方向](https://github.com/vdurmont/semver4j/commit/576908825e8c991972244af093e628940eb7ecd6) | 首稿 1 条复现，追加 2 条。最终旧版 2 失败、1 通过，修复版 3 通过 | 2/4 → 4/4，变更行始终 4/4 | [输入约定](fixtures/junit-author/semver4j/lock.json) · [首轮](fixtures/junit-author/semver4j/round-0.json) · [补测](fixtures/junit-author/semver4j/round-1.json) · [Java](fixtures/junit-author/semver4j/GeneratedRegressionTest.java) |
| [Commons Net 所有者和组次序](https://github.com/apache/commons-net/commit/752a551c95abe091bd69a4c68c8f9d900e5e3b67) | 两条测试各设置 5 个属性。旧版 2 失败，修复版 2 通过 | 变更行 2/2，行上无条件分支 | [输入约定](fixtures/junit-author/commons-net/lock.json) · [执行](fixtures/junit-author/commons-net/round-0.json) · [Java](fixtures/junit-author/commons-net/GeneratedRegressionTest.java) |

semver4j 限定单数字主版本、相同次版本及补丁版本，使用归一化的 -1、0、1 判据。首轮只比较较小版本。追加方法分别比较较大版本及相同版本。Commons Net 使用 Unix 文件列表的所有者在组名之前这一约定，固定文件类型、字段宽度和时间字段缺省条件。模型看到双侧片段，故本实验验证已知修复的回归复现能力。两个样本不足以估计通用检出率或证明优于其他工具。

## 开发验证

- [编译诊断](fixtures/junit-author/repair/compilation.json)针对刻意写错的[开发首稿](fixtures/junit-author/repair/broken.java)。两侧找不到工厂，真实 DeepSeek 根据诊断生成 [Span.from 修复方案](fixtures/junit-author/repair/repaired.json)，保留输入 10，双侧重编译通过。该例独立于上述历史样本。
- 工作台在本机 Edge 使用临时 Spring 项目。开发中一次真实回复写入了猜测的布尔预期，校验器拒绝该回复。加入一次格式纠正机制后重新验证，完成[实测首轮](fixtures/junit-author/workbench/iteration-0.png)和[补测](fixtures/junit-author/workbench/iteration-1.png)。双版本变更分支从 3/6 提高到 5/6，剩余负数分支超出 4 至 6 的输入范围。见[生成源码](fixtures/junit-author/workbench/GeneratedRegressionTest.java)与[工作台调用顺序](fixtures/junit-author/workbench/ui.json)。
- 离线集成测试使用可控模型回复和真实编译器、Spring、Mockito、JUnit、JaCoCo，覆盖错误输入、替换断言、过期审批、错误运行、无增益停止、入库和复用。受控回复不计入真实模型实验。

## 复核

```powershell
npm run test:junit-author
npm run test:junit-workbench
npm run test:junit-freeze
node scripts/check-author-study.mjs
```

最后一项不请求模型。它根据留档回复重建测试，并核对计划、校验摘要、编译、执行稳定性和覆盖增量。保留本机实验仓库时可加 `--original` 核对提交关系、生产文件 Git 对象和首稿载荷。原始源码载荷、完整仓库和密钥不随项目发布。离线记录不能单独证明外部服务身份。

重新做独立实验时，在新目录内准备未检出工作树的 `repo` 和与 lock.json 中 setup 对应的 `setup.json`。运行 `node scripts/author-study.mjs <目录> preview`，核对 payload.json 后用 `draft <预览摘要>`，审核 Java 后用 `execute <计划编号>`，根据测量结果可用 `extend <已运行计划编号>`。后两种生成操作 draft 和 extend 会调用付费模型并允许诊断修复。开发项目的真实模型验证可单独运行 `node scripts/check-junit-author.mjs --live-repair` 或 `node scripts/check-junit-workbench.mjs --author-live --allow-remote`。
