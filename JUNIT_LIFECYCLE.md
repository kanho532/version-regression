# 从版本变化到 JUnit 入库复用

从版本分析进入时可使用[调用图和限长源码上下文](JUNIT_GRAPH.md)。带图的测试即使全部通过，也需要至少一行可核验的变更命中证据才能入库。旧档案仍按原有规则复核。

## 第一次执行

准备 JDK 21、Maven、Node 20 以上和 Git。在项目根目录执行以下命令。将路径替换为本地受信任的仓库。

```powershell
npm ci
mvn "-Dmaven.repo.local=$PWD/.local/m2" package
npm run junit:setup
npm run project:add -- billing "C:\work\billing"
npm start
```

1. 在工作台顶部点击「JUnit 回归」，选择登记项目、基线 B、目标 H 和模块，点击「分析变更并匹配测试」。已有分析计划可以直接点击「分析 JUnit 缺口」。分析快照保存完整提交 SHA。
2. 展开「变更方法与影响类型」，查看影响路径，选择两个版本共有的公开入口。列表优先显示直接变更和调用变更方法的入口。最多读取 120 个受影响类型，列出 200 个方法。查看警告和完整分析记录，确认是否有签名变化、解析失败或截断。
3. 对照源码测试、目录推荐和可复用记录。前两项按类型关联，重载方法可能同名，仍需核对实际覆盖。已入库测试的上次目标与本次基线对应时，可以直接复用。需要新增用例时点击「为所选方法准备缺失测试」。
4. 核对表单预填的签名、构造参数、属性和 Spring 依赖。调整示例范围，选择 Mock 的参数和返回字段，按独立需求填写预期规则、依据、主题与条数。选择 AI 输入范围，点击「检查规则与分支缺口」。选择本地分支与边界，或核对外发数据后授权 DeepSeek 生成。基础模式发送 concept、parameters、returns 和 count，最多一次格式纠正。源码模式增加变更片段、类型、绑定、调用路径与依赖信息，需单独授权，只请求一次。原稿、校验错误和用量在本机保存。
5. 核对输入、风险推测、独立判据和 Java 源码，可加入静态分支补测。模型编写受限的 Jupiter 方法，系统把 verifyCase 展开为对象构造、容器、被测调用和断言。预期来自用户规则，AI 的风险描述可能有误。审核后可下载源码。
6. 信任两个提交和依赖后点击「一键编译、修复并执行」。若自动修复改变源码或新增依赖，检查修复说明与新源码，重新审核和授权。也可选择「仅预检与修复」。测试使用本机权限，临时目录不提供安全沙箱。
7. 每侧执行两轮，第一轮采集 JaCoCo。查看分支命中数、分母及百分点变化，结合输入、预期和失败详情核对结果。无分支时只显示指令命中情况。点击「确认将稳定测试入库」。保留稳定回归时须额外勾选确认。异常、波动、双侧失败或证据不足时禁止入库。整组用例按 JG- 编号保存，源码保存在审核档案中，不改业务仓库。
8. 以 H 为基线、修复版本 F 为目标再次分析。选择匹配记录并点击「沿用原判据，生成复用草案」。重新审核和运行后，系统核对 H 的历史结果并按原编号续存证据。复用无需再次请求模型。

## Spring 与独立判据

以下为一个带仓储接口的示意规格，类名、构造参数及规则需对应实际项目。字段 price 只参与替身返回值。每个测试独立创建容器，具名替身可配合限定名注入。纯实现类填入 beans，替身填入 mocks，同一接口不应重复注册主依赖。

```json
{
  "module":"app", "type":"transit.Fare", "method":"total", "mode":"SPRING",
  "fields":[
    {"name":"stops","type":"int","min":1,"max":10},
    {"name":"price","type":"int","min":1,"max":3}
  ],
  "args":[{"type":"transit.Trip","create":["stops"],"properties":["stops"]}],
  "mocks":[{"type":"transit.Rates","name":"rates","primary":true,
    "stubs":[{"method":"fee","args":["stops"],"returns":"price"}]}],
  "returns":"int", "count":1, "concept":"路程附加费",
  "requirement":"七站起加三元", "expected":"stops >= 7 ? price + 3 : price"
}
```

对应本地候选如下。

```json
{"objective":"短途","methods":[{"risk":"首站","code":"@Test void testOne() { verifyCase(1, 2); }"}]}
```

## 编译与范围

- javac 使用 Git 中的生产树，禁用注解处理。首次使用锁定库，失败后可重试同一提交中 POM 声明的兄弟模块和能解析的本地 Maven JAR。支持部分父级属性、版本管理和传递依赖。不会运行 Maven 插件、项目脚本或联网补包。
- 缺失包可从显式 import 查找项目 .local/m2 下最多 4000 个标准 Maven JAR。仅当具体类具有唯一候选时尝试，保留坐标和 SHA-256。若声明版本不在缓存中，候选可能与上游版本不同，必须人工核对后才能执行。依赖变化后应重新预览。没有候选或多个版本时保留诊断。
- 若生成的构造调用不可用，静态分析两边匹配类型的公开工厂方法。名称限 of、from、create、valueOf、getInstance，按参数个数筛选，只有两侧候选唯一且一致时才尝试。重新编译通过后产生新计划，输入与独立断言必须一致。无法推断工厂和构造器语义是否相同，仍需审核。
- 最多展开四轮同类辅助方法，支持简单条件返回、属性映射、部分整数转换和空值检查。静态结果用于选择输入。循环迭代、复杂赋值、跨类调用、泛型集合及未知外部调用可能跳过。JaCoCo 以同名方法的 JVM 描述符分列，不能将全部重载覆盖当作入口自身覆盖。
- 固定 Spring 容器与 Mockito 替身不覆盖完整 Boot 启动、真实数据库事务、资源加载、Lombok 或整个 Maven 构建。预览时发现不受支持的业务方法应保留诊断。

## MCP 和存储

MCP 使用项目的 scripts/agent.mjs。先调用 analyze_versions，再用 analysisId 调用 suggestions_business_junit。preview_business_junit 和 draft_business_junit 支持本地草稿，其他操作包括 review_business_junit、supplement_business_junit、preflight_business_junit、compilation_business_junit、result_business_junit 与 reuse_business_junit。

工作台勾选审核和信任后可签发一次性执行凭据。仅把 planId 和 ticket 交给 authorized_business_junit，十分钟内单次有效。MCP 无签发、模型付费调用和直接入库权限。执行后从工作台重新打开对应运行，核对并入库。

CLI 入口为 node scripts/business-junit-service.mjs 操作名，标准输入为 JSON。promotion 接收 planId 和 runId，返回目录版本和 catalogToken。publish 同时需要 approvedPlan、catalogToken，失败保留还需 confirmRegression 为 true。请勿在未经复核时自动代填审批。

目录及分析分别位于 .local/catalogs 与 .local/analyses。生成档案位于 VR_GENERATED_ARCHIVE 指定目录，默认 .local。需要同时备份 business-junit-plans、business-junit-compilations、business-junit-runs、business-junit-bindings 和 model-traces。历史依赖摘要不一致的旧计划无法直接按新版执行。可用 [验收报告](JUNIT_LIFECYCLE_RESULTS.md) 中的命令核查历史记录。
