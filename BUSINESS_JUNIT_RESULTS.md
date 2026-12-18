# 业务 JUnit 独立验收记录

2026-12-15。Windows、Node.js 22、JDK 23、JUnit Jupiter、JaCoCo 0.8.13、Spring 6.2.8、DeepSeek Flash。**主验收三个项目中，工作台完整走通一个。补充的两个项目中走通一个。** 另有独立的开发示例证明真实模型、复杂输入、Spring 装配、分支补测和浏览器下载可组合运行。下文保留所有拒绝、编译失败和装配异常。

## 先冻结，后验收

- 先在临时开发仓库测试普通实例、空值守卫、对象嵌套、构造器与字段注入、修复复用、审核失效和浏览器操作。香港时间 12:37:02 保存了[本轮冻结清单](business-junit-freeze.json)，共 71 个文件，清单 SHA-256 为 `cd42810ecef8391d08549cc5bc8cc0f3e799b486578eb9b844e85199ffc214ee`。验收结束后重新校验一致。清单及时间均为本地记录。
- 遵照[主协议](BUSINESS_JUNIT_PROTOCOL.md)先确定三个项目，之后才读取生产源码。主验收结束后，另写[补充说明](BUSINESS_JUNIT_SUPPLEMENT.md)，摘要为 `f8e51a86c55cc62e3861f6974097ac16ce8036204ca2e6eb4bd8a47806edac68`，在读取其余两个仓库前保存。补充项目沿用同一引擎、提示、依赖和计分规则，未替换失败样本。
- Git 浅克隆不检出工作树。只打开生产代码或依赖声明。未读取仓库测试内容，未运行其测试、构建或注解处理。每项先保存独立业务规则、输入域、上游 B、单点人工故障 H、恢复原始树的 F 及摘要，再生成模型方法。模型只收到业务概念、参数域、返回值类型和数量。
- 使用工作台同一业务服务。Jupiter 每侧跑两轮，一轮带 JaCoCo，一轮不带。编译失败和容器异常不能确认为业务回归。只有原版通过、故障版产生断言失败、固定源码复用并在 F 恢复，才计为完整检出。所有正式项目的失败或通过均保留，未重写被拒绝的模型方法。

## 主验收

| 项目 | 首份模型内容 | 进入工作台执行 | 结果 |
| --- | --- | --- | --- |
| [Spring Web](https://github.com/spring-guides/gs-testing-web/tree/59fdb257403b4aea13c254bfbbe6fca7794483b8) | 1 个方法直接通过 | 编译成功 | 检出注入服务漏掉逗号，F 恢复 |
| [Commons Math](https://github.com/apache/commons-math/tree/16abfe5de688cc52fb0396e0609cb33044b15653) | 两轮都写入模型预期 | 系统拒绝，未编译 | AI 生成失败 |
| [Commons Validator](https://github.com/apache/commons-validator/tree/63bb9d1e1eef0efccd5f093c4e97d3abbeafabdc) | 首轮被拒，修复后通过 6 个 | 固定类路径无法编译 | 工作台未检出，单独复核导出源码成功 |

**Spring Web。** 控制器由真实 Spring 容器创建，构造器注入服务。控制器自身未变，故障只改服务输出。独立要求精确返回 `Hello, World`，H 实际返回 `Hello World`。B 和 F 各 0/1 误报。只调用控制器方法，未启动 HTTP 服务。无输入、无条件分支的固定行为只能说明装配与断言成立。[源码](fixtures/business-junit/spring/GeneratedRegressionTest.java) · [原始回复和结果](fixtures/business-junit/spring/evidence.json)

**Commons Math。** 依据[分数的自然顺序](https://commons.apache.org/proper/commons-math/javadocs/api-3.6.1/org/apache/commons/math3/fraction/Fraction.html)独立计算正分母分数之差的符号。故障把相等误当作小于。两轮模型都没有保留 EXPECTED，其中第二轮把 9/12 与 2/3 判成相等。系统拒绝了整份回复。属性已映射到四个输入，但 Java 的 long 强制转换导致 8 条条件跳过。

另行从输入域端点按字典序取 6 个本地对照，不采用模型给出的断言或输入，不计入 AI 成绩。每个方法实际构造两个 Fraction，B 与 F 各通过 6/6，H 失败 2 条，B 覆盖 4/4 个分支。[本地对照源码](fixtures/business-junit/math/GeneratedRegressionTest.java) · [两份被拒的原文及对照记录](fixtures/business-junit/math/evidence.json)

**Commons Validator。** 按[范围校验 API](https://commons.apache.org/proper/commons-validator/apidocs/org/apache/commons/validator/routines/IntegerValidator.html)设定闭区间规则，用两端有符号差的乘积判定。5 个静态目标可求值，没有新增输入。工作台缺少该项目传递编译所需的 Commons Collections、BeanUtils、Digester 和 Logging，javac 失败。未改变冻结类路径。

另按项目生产 POM 在独立目录补齐四个依赖，原样编译已导出的 Java 文件。B 和 F 各 6/6 通过，H 把上界排除在外，119 落在 [40,119] 的断言失败。两轮一致。这项只说明导出文件可单独运行。[源码](fixtures/business-junit/validator/GeneratedRegressionTest.java) · [编译诊断及外部运行](fixtures/business-junit/validator/evidence.json)

## 补充观察

| 项目 | 模型与编译 | 实际结果 |
| --- | --- | --- |
| [Spring 多模块](https://github.com/spring-guides/gs-multi-module/tree/d88a2b721bda3798a6a934987157498e66da06c5) | 首轮 6 条，编译成功 | 两版均出现 6 条装配异常，业务代码未执行，禁止复用 |
| [Commons Collections](https://github.com/apache/commons-collections/tree/634fbbb798ca6937f6288ada71428ede5b1a11dc) | 首轮 6 条，静态补测 1 条 | 模型已检出边界错误，补测将 H 的实测覆盖从 6/8 提高到 7/8 |

**Spring 多模块。** 构造配置对象后调用 setter，要求服务完整保留配置文本。故障改为大写。服务的 EnableConfigurationProperties 自动注册配置 Bean，与显式单例构成同类型的两个候选，构造器无法选择。两轮均标记 INCONCLUSIVE，目标指令数为零。没有误算成 6 个检出或 6 个误报。[源码](fixtures/business-junit/config/GeneratedRegressionTest.java) · [装配记录](fixtures/business-junit/config/evidence.json)

**Commons Collections。** 对两个字符分别构造前导存在位及 16 个数据位的独立位串，超过有效前缀返回 false。H 把排他上限错改为包含上限。模型在位置 0、上限 0 时已检出问题。静态分析可求值 4 项，另有 16 项因不能展开 LENGTH 等表达式而跳过。补测输入为 `Az, 33, 0`，使 H 多跑到一个分支，没有多发现一个故障。B 和 F 各 0/7 误报，B 覆盖在补测前后均为 7/8。[源码](fixtures/business-junit/collections/GeneratedRegressionTest.java) · [原始计划、补测与修复结果](fixtures/business-junit/collections/evidence.json)

## 成本及解释

| 项目 | 调用次数 | 输入 token | 输出 token | 返回总耗时 |
| --- | ---: | ---: | ---: | ---: |
| Spring Web | 1 | 270 | 186 | 1.28 秒 |
| Commons Math | 2 | 1,107 | 2,486 | 9.79 秒 |
| Commons Validator | 2 | 988 | 1,659 | 6.33 秒 |
| Spring 多模块 | 1 | 301 | 1,391 | 8.71 秒 |
| Commons Collections | 1 | 340 | 4,620 | 29.75 秒 |

主验收使用 6,696 token，补充观察 6,652 token，合计 13,348 token。包含被拒绝的回复，未获得账单金额。五项首次内容合格 3 项，一次自动修复后累计合格 4 项。工作台实际完成的两个陌生项目中，B 与 F 各 0/8 误报，其中 7 个是模型方法、1 个是静态补测。未执行成功的项目不进入误报分母。没有在有效运行中发现漏检，另外三项缺乏工作台端到端业务判定，不能据此估计总体漏检率。

范围限制包括手选样本、人工注入单点错误、独立规则和对象绑定需人工提供、公开源码可能已被模型见过、复杂强制转换与常量暂未完全支持、跨模块类路径和框架自动配置不完整。当前支持明确的对象构建和依赖图，不等于任意 Spring Boot 项目都能直接运行。

## 工作台完整开发演示，单独计分

另建无既有测试的维修计费仓库。通过真实 Edge 页面向 DeepSeek 发出请求，模型首轮返回 4 个方法，消耗 1,008 token。页面补测再加 4 条，审核后下载 Java 文件并与计划逐字核对。测试通过 setter 构造 Ticket，传入 Details 记录，容器注入 Labor，最后从 Invoice 读出金额。原始 4 条方法未检出错误，H 分支覆盖 6/8。补测后 H 为 7/8，23 小时的加急价应为 352，实际为 333。该示例不属于任何陌生项目统计。

[开发演示源码](fixtures/business-junit/development/GeneratedRegressionTest.java) · [两套运行记录](fixtures/business-junit/development/evidence.json) · [浏览器截图](fixtures/business-junit/development/workbench.png)

## 复核

- `node scripts/freeze-business-junit.mjs` 核对已冻结的引擎、工作台、开发测试与协议。
- `node scripts/check-business-study.mjs` 从归档重新识别候选、检查拒绝、重建测试源码和独立断言，核对各方法及结果。加 `--original` 会与本机原始 Git、模型记录、计划和运行归档核对。
- `node scripts/check-business-live-record.mjs` 核对浏览器开发演示原始方案和补测方案。以上复核均不重新调用模型，不执行陌生项目代码。
- 可按 [准备脚本](scripts/prepare-business-holdout.mjs)在新目录 `.local/business-junit-v2` 下分别准备 spring、math、validator、config、collections 的固定上游 HEAD。初次执行准备脚本生成主样本，另加 `--supplemental` 生成补充样本。对可信仓库运行 `node scripts/business-holdout.mjs preview spring collections` 后用同一命令的 `offline` 操作重放原始候选。需先按[操作指南](BUSINESS_JUNIT.md)安装依赖并构建。本地复用模型候选不算新模型实验。
