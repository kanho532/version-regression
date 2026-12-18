# 工作台里的 JUnit 业务回归

此入口适用于可以用独立规则断言的 Java 业务方法。支持静态调用、构造业务对象和 Spring 容器注入。原有[静态方法 CLI](JUNIT_AI.md)和第一轮冻结记录继续保留。

## 从工作台运行

1. 使用 JDK 21 或更高、Node.js 20 或更高、Git 和 Maven。在项目根目录执行 `npm ci`、`mvn package`、`npm run junit:setup`。安装脚本仅补齐缺少的 jar，按 [30 个依赖的摘要](scripts/junit-libraries.json)逐项校验。已有文件校验不符时需先查明原因。新版也可以[从 Git 变更开始并回到用例库](JUNIT_LIFECYCLE.md)。
2. 用 `npm run project:add -- 项目编号 仓库绝对路径` 登记本地 Git 项目。执行 `npm start`，点击顶部「JUnit 回归」。也可从「AI 测试档案」进入「JUnit 业务回归」。只读演示模式不能执行。
3. 选择两个提交和模块，分析后选中方法，按[八步操作指南](JUNIT_LIFECYCLE.md)填写可视化表单。下文的 JSON 仅供「高级设置」导入或对照字段。预览后可由本地分支与边界生成或授权 DeepSeek。默认发送 concept、字段域、标量返回类型与数量，最多一次格式修复。可另选[限长变更上下文](JUNIT_GRAPH.md)，授权一次带生产源码的请求。核对全部载荷，排除隐私数据。原始回复和用量保留在本机。
4. 审核模型方法、对象构造、Spring Bean、预期与版本。有输入缺口时可点「加入分支补测」生成新的独立计划。勾选核对后可下载源码。必须另行信任生产代码才能编译并执行。仅对可信仓库操作，临时目录不能阻止生产代码访问系统资源或网络。
5. 查看逐项状态、JaCoCo 覆盖和两轮一致性。从上方列表可重开最近 60 个计划和最近 60 次执行对应的记录。复用时自动以上次目标作为新基线，原始方法、输入、判据和源码摘要必须一致，重新审批后才能运行。

## 对象和依赖规格

以下示意一个服务方法 `FeeService.quote(Order order)`，其中订单用 setter 传入一个不可变明细，服务通过 Spring 注入定价组件，返回对象上读取金额。类名、方法和业务规则须换成实际项目的约定。

```json
{
  "mode": "SPRING",
  "type": "demo.FeeService",
  "method": "quote",
  "beans": ["demo.PricePolicy"],
  "fields": [
    {"name": "quantity", "type": "int", "min": 1, "max": 100},
    {"name": "express", "type": "boolean"}
  ],
  "args": [{
    "type": "demo.Order",
    "set": [{
      "property": "line",
      "value": {
        "type": "demo.Line",
        "create": ["quantity", "express"],
        "properties": ["quantity", "express"]
      }
    }]
  }],
  "result": {"type": "demo.Quote", "accessor": "getAmount"},
  "returns": "int",
  "concept": "数量折扣和快递费",
  "requirement": "每件 4 元，满 20 件减 8 元，加急另收 5 元",
  "expected": "quantity * 4 - (quantity >= 20 ? 8 : 0) + (express ? 5 : 0)",
  "count": 6
}
```

- 目标是公开顶层类型的公开方法。默认使用 `src/main/java`。子模块可加 `module` 相对目录。支持 0 至 8 个字段及 1 至 12 个初始方法，无输入时用空 fields、空 args 和 count 为 1。字段支持 int、long、boolean、String，整数输入在有符号 32 位内，字符串使用可打印 ASCII 枚举。断言支持范围与[第一轮表达式](JUNIT_AI.md)一致。
- `STATIC` 调用类方法。`INSTANCE` 用 receiver 定义接收对象，缺省调用无参构造。`SPRING` 每个测试用独立的 [AnnotationConfigApplicationContext](https://docs.spring.io/spring-framework/docs/6.2.0-M4/javadoc-api/org/springframework/context/annotation/AnnotationConfigApplicationContext.html)，注册服务与 beans 中的实现类并刷新容器，支持构造器和字段注入。新版将显式构造的依赖注册为主 Bean，允许用 mocks 声明具名 Mockito 替身。
- args 缺省按字段顺序传参。字符串代表字段名。对象可用 create 传构造参数，factory 指定静态工厂名，set 调用 JavaBean setter。支持四层构造对象，properties 描述构造参数对应的属性，供静态分析使用。result 可将复杂返回对象的单个无参访问器投影为标量。模型只生成扁平输入和单条断言方法骨架，程序按绑定重新生成 Java 源码。
- 模型与本地候选可以提供 `@Test void testName() { verifyCase(1, true); }`。本地还兼容旧版 EXPECTED 与 Subject.call 骨架。模型载荷仅含业务概念、字段域、返回类型和数量。
- 接口也可通过 `node scripts/business-junit-service.mjs 操作名` 调用，标准输入是一份 JSON。preview 接收 projectId、base 和 target 完整 SHA、spec。draft 追加 previewId 和 candidate 字符串或 allowRemote 为 true。review、supplement 传 planId。export 还需 approvedPlan 与 planId 一致，execute 另需 trustCode 为 true。reuse 传 planId、runId、新 target 和 confirmRules 为 true。history 传空对象，result 传 runId。CLI 进程成功时仍需读取 outcomes 判定测试结果。

## 如何解读

静态分析尝试把 getter、record 访问器、字段、常量、非空绑定及简单局部辅助方法还原到模型输入。可求值项分为条件和相邻整数边界，行号对应规范化后的方法体。按遍历位置配对的跨版本条件、最多 12000 次候选搜索与最多 24 条最终输入均为启发式。复杂赋值、循环、集合、第三方方法、构造时归一化、属性别名和重载可能引起误判或跳过。不能把静态命中数当作覆盖率。

编译仅读取两版 Git 生产树，禁用注解处理，不运行仓库构建或测试。使用固定的 Spring 6.2.8 和 API 依赖。每侧一轮开启 JaCoCo，一轮不开启，校验 Jupiter 方法身份、结果和跳过数。JaCoCo 只统计目标类的同名方法，按 JVM 描述符分列，0/0 表示没有可计数分支。异常或完全没有目标指令记录为 INCONCLUSIVE，波动为 UNSTABLE。执行记录在 `VR_GENERATED_ARCHIVE` 下的 business-junit-plans、business-junit-runs 和 model-traces，默认在 `.local`。

本入口不负责完整 Spring Boot 启动、数据库、动态仓库代理、自动推断替身行为、应用资源加载或 Lombok 生成代码。可解析部分 Maven 依赖并在预检时提出[修复计划](JUNIT_LIFECYCLE.md)。首轮开发验证命令为 `npm run test:junit-business`，浏览器可配置 `PLAYWRIGHT_CHANNEL=msedge`。参见[早期独立协议](BUSINESS_JUNIT_PROTOCOL.md)和[早期验收结果](BUSINESS_JUNIT_RESULTS.md)。
