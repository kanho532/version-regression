# 生成与复用 JUnit Jupiter 测试

这是一个独立 CLI，适合有明确业务规则的 Java 纯函数。模型决定风险场景、方法名、调用输入并撰写单条断言方法。程序验证语法和参数，绑定类与方法，按本地独立需求计算预期，再生成完整的 `GeneratedRegressionTest.java`。不接收模型提供的预期值，不把基线输出视为真值，也不直接执行模型原文。

## 准备环境

使用 JDK 21 及以上、Node.js 20 及以上、Git 和 Maven。在本项目下运行 `npm ci` 和 `mvn package`。把 [JUnit Console 1.12.2](https://repo.maven.apache.org/maven2/org/junit/platform/junit-platform-console-standalone/1.12.2/junit-platform-console-standalone-1.12.2.jar) 按原文件名放到 `.local/tools`。执行前会校验 SHA-256。运行 `npm run test:junit-ai` 可在临时仓库验证隔离、错误候选、阈值变更、错误审核摘要及后续修复。这个检查不调用付费模型。

## 编写独立需求

下面是开发检查中的仪器周期示例。实际使用时按自己的业务规范和签名填写 `spec.json`。参数顺序与方法签名一致，名称可以匿名化。若生产源码位于子模块，在顶层加上 `"module": "core"` 等相对路径。

```json
{
  "type": "lab.Cycle",
  "method": "duration",
  "returns": "int",
  "count": 6,
  "concept": "仪器周期，取决于负载和快速模式",
  "fields": [
    {"name": "units", "type": "int", "min": 0, "max": 60},
    {"name": "rapid", "type": "boolean"}
  ],
  "requirement": "空载停机。快速模式下，9 至 15 的奇数负载为 3 分钟，偶数为 4 分钟。其余默认 8，20 为 7。",
  "expected": "units == 0 ? 0 : rapid && units >= 9 && units <= 15 ? 4 - units % 2 : units == 20 ? 7 : 8"
}
```

只匹配单一公开顶层类型的 `public static` 方法。参数为 1 到 6 个，支持 `int`、`long`、`boolean` 和 `String`。整数输入限有符号 32 位，字符串需提供 `values` 枚举，限可打印 ASCII。返回同样四类之一，long 预期必须能用 JS 安全整数表示。预计异常、对象、数组、浮点、依赖注入及多模块联合编译不在范围内。

`expected` 是受限表达式。支持条件表达式、布尔逻辑、整数四则运算、取余、部分位运算、字符串拼接、length、charAt、substring、equals 和 Math.min/max/abs。除法向零取整，除零及不安全整数报错。此处采用数学整数及字符串值比较，不能模拟 Java 溢出、引用相等或完整类型转换。独立规则需人工核准，错误规则可能让正确版本报错。

## 审核和执行

PowerShell 示例如下。把仓库、提交和文件路径换成实际值，并在每一步核对输出。使用 `npm run junit:ai -- inspect` 也可调用同一入口。

```powershell
$cli = 'scripts/junit-cli.mjs'
$pair = @('--repo','D:\project','--base','v1','--target','v2','--spec','spec.json')
node $cli inspect @pair
$draft = node $cli draft @pair --deepseek --allow-remote | ConvertFrom-Json
$draft.plan.methods
$draft.code
$draft.branches
$chosen = $draft
if ($draft.branches.additions.Count) {
  $chosen = node $cli supplement @pair --plan $draft.planId | ConvertFrom-Json
}
node $cli review @pair --plan $chosen.planId
```

`inspect` 的 `modelPayload` 是首次请求的业务数据。请先检查 concept、参数名和枚举是否可外发。DeepSeek 使用项目现有配置。也可设置 `VR_PLAN_MODEL` 并通过本机兼容接口生成。默认仅允许一次格式修复，`--no-repair` 可关闭。离线检查可用 `draft --candidate candidate.json` 替代模型。候选需要 objective 和 methods，每项有 risk 和 code，数量须与 count 相同，方法名和输入不可重复。一个方法的格式如下。

```java
@Test void testEmpty() { assertEquals(EXPECTED, Subject.call(0, false)); }
```

JavaParser 读取两版源码，提取嵌套条件、短路守卫、提前返回、三元表达式及 switch。局部变量只尝试有限展开。静态搜索至多抽取 12000 个点，优先选取两版条件结果相反和变更分支未见的输入。补测后总数不超过 24。`prior` 与 `projected` 包含单个条件结果和按位置配对的分歧目标，后者是加入建议后的预测。不可解析项见 `skipped`。这些数字不代表动态覆盖率。方法调用、循环状态、数组和复杂控制流可能导致漏测或多余建议。

审核源码及每个断言后，使用实际摘要。导出不会覆盖已有文件。运行会执行目标仓库提供的生产代码，临时目录和环境变量过滤不能提供安全沙箱。只在可信环境对已核查的代码使用 `--trust-code`。

```powershell
$id = $chosen.planId
node $cli export @pair --plan $id --approve $id --out GeneratedRegressionTest.java
$run = node $cli run @pair --plan $id --approve $id --trust-code | ConvertFrom-Json
$run.outcomes
$next = @('--repo','D:\project','--base','v2','--target','v3','--spec','spec.json')
$reuse = node $cli reuse @next --plan $id --run $run.runId | ConvertFrom-Json
node $cli review @next --plan $reuse.planId
node $cli run @next --plan $reuse.planId --approve $reuse.planId --trust-code
```

每一侧从 Git 提交的 `src/main/java` 提取普通 Java 文件，忽略 module-info，单独编译测试及所需生产依赖。类路径只包括 JUnit 和本模块，关闭注解处理，不调用仓库构建或旧测试。每版启两个 JVM，核对执行身份、方法名、数量、失败及跳过项。退出码 0 表示全部通过或恢复，2 表示有回归、双侧失败、异常或不稳定，1 表示配置、审核或执行流程失败。

计划、模型回复、报告摘要和结果分别存放于 `VR_GENERATED_ARCHIVE` 下的 `junit-plans`、`model-traces`、`junit-runs`，默认根目录为 `.local`。原始 XML 只在临时目录内解析。保留整个归档以便复用。复用要求新基线等于上次目标、独立规则和测试源码不变、历史结果稳定，执行时还会比对新基线和历史结果。内容摘要用于防止意外混用，不是用户身份签名。
