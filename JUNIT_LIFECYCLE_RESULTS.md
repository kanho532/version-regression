# Git 变更到 JUnit 复用的独立验收

2026 年 12 月 17 日。第一批预选 3 个陌生仓库，**2 个完成首次闭环，1 个编译失败**。通用缓存修复完成并再次冻结后，新增独立项目 jsoup 完成闭环。之前失败的 Spring 项目复查通过，原始分数保留为 2/3。

## 验收方法

- [首次协议](JUNIT_LIFECYCLE_PROTOCOL.md)与[101 个文件的冻结清单](junit-lifecycle-freeze.json)先于三个仓库的获取。首批的归一化源码已[单独封存](fixtures/junit-lifecycle/source-v3.json.gz)。第二批按[补充协议](JUNIT_CACHE_PROTOCOL.md)与[107 个文件的冻结清单](junit-lifecycle-cache-freeze.json)独立记录。
- 每个项目从上游快照创建只含生产源码和 POM 的 Git 提交 B，在单一生产文件中注入一处故障 H，F 恢复 B 的树。未读取上游测试来设计断言，初始用例库为空。以下为注入故障，不能据此主张上游项目存在缺陷。
- 人工选定公开接口、有效字段域和独立预期。系统读取 B/H 分析快照，核对方法候选。DeepSeek 只接收抽象概念、字段域、返回类型和方法预算。模型写受限的 Jupiter 方法，程序展开绑定、Mockito、实际调用和断言。每轮保留原始回复。人工选定的判据和输入域影响结果。
- 执行 B/H 和 H/F，每侧分别开启和关闭 JaCoCo 各跑一次。只有核对了方法身份、执行数、覆盖、结果及失败原因的稳定组才入库。H 在两次分析中结果一致，F 与 B 的 Git 树相同。每组通过下一版自动推荐生成复用草案，重新审核后运行。原源码、断言、用例编号和目录版本保持不变。
- 独立实验使用服务接口和隔离目录。工作台及 MCP 联调使用独立的开发仓库，不计入陌生项目成绩。MCP 执行由工作台签发一次性凭据，实际验证了二次使用被拒绝、工作台读回并续存结果。

## 首次冻结

| 上游快照及公开依据 | 首次回复与编译 | B 到 H 实测 | H 到 F 复用 |
|---|---|---|---|
| [Spring REST](https://github.com/spring-guides/gs-rest-service/tree/331517b6d0d187f470523a4386d3ad915cdd5408/complete) · [问候格式](https://spring.io/guides/gs/rest-service/) | 一次接受，6 条编译通过 | 5 条持续通过，1 条检出多词姓名截断。方法无可计数分支，目标命中 20 条指令 | 1 条恢复，其余通过 |
| [Spring MySQL](https://github.com/spring-guides/gs-accessing-data-mysql/tree/030388341cf1ec0b1b21fde15801f9d26fb27748/complete) · [正常写入回执](https://spring.io/guides/gs/accessing-data-mysql/) | 一次接受，6 条原稿和 7 条合并组都因缺失注解编译失败 | 未运行，不能判定 | 未入库 |
| [Commons Codec](https://github.com/apache/commons-codec/tree/739b31cfa5e2f28e243c8ffabef7868fd46cfed4) · [字符校验约定](https://commons.apache.org/proper/commons-codec/apidocs/org/apache/commons/codec/binary/Base64.html) | 首次把枚举 `-_=` 错写成 `- _=`。校验拒绝，模型第二次通过，6 条编译通过 | 5 条持续通过，1 条检出合法空格被拒绝。String 入口无可计数分支，目标 byte[] 重载 4/4，byte 重载 6/8 | 1 条恢复，其余通过 |

首批模型别名 deepseek-flash，问候、写入和编码校验分别用了 1,026、882 和 2,351 个模型 token，合计 4,259。模型首答直接通过格式和输入校验 2/3，纠正后 3/3。首批执行 12 个不同测试方法，发现两处注入故障。Codec 这次选出的 6 条都预期为真，未验证非法字符的负向行为。重载内部的循环没有产生可求值的额外补测。

- Spring REST 的 [JUnit](fixtures/junit-lifecycle/greet/draft/GeneratedRegressionTest.java) 和 [完整记录](fixtures/junit-lifecycle/greet/evidence.json) 对应 867b28438 → e6e4e2772 → a281b3df0。
- Spring MySQL 的 [JUnit](fixtures/junit-lifecycle/mysql/draft/GeneratedRegressionTest.java) 和 [原始失败](fixtures/junit-lifecycle/mysql/evidence.json) 对应 2549d8223 → 95fcd5239 → 42e289a63。
- Commons Codec 的 [JUnit](fixtures/junit-lifecycle/codec/draft/GeneratedRegressionTest.java) 和 [两次回复及执行](fixtures/junit-lifecycle/codec/evidence.json) 对应 f883d4f3a → 31dd71185 → a352fa135。

## 第二次冻结

**新独立项目**使用 [jsoup 的方法说明与生产源码](https://github.com/jhy/jsoup/blob/d90d57521d931db7bf7ee464a4c0a1a9293db088/src/main/java/org/jsoup/internal/StringUtil.java)。17160bf18 → 5b422b730 → fdd871e9b。模型首次回复通过，使用 769 个 token。初次 javac 失败，缓存索引找到提供两个显式导入类的唯一 JAR，重试成功。6 条方法中，单字符 a 检出错误的空白判断，复用时恢复，其他 5 条持续通过。两侧方法分支均为 7/8。循环索引无法求值的 4 个静态项被明确跳过，测试域没有包含 null。见 [Java 源码](fixtures/junit-cache/jsoup/draft/GeneratedRegressionTest.java)和[编译与复用证据](fixtures/junit-cache/jsoup/evidence.json)。

**原 Spring MySQL 失败复查**沿用原回复、测试源码和判据，没有再次调用模型。缓存修复后，原稿 6 条有 3 条复现较长昵称收到错误回执。静态补测新增 1 条长度恰为 8 的正常输入，目标分支 2/2，未增加故障数。最终 7 条入库，恢复版本 3 条恢复、4 条持续通过。使用真实 Spring 容器和 Mockito 仓储接口，未启动 MySQL，断言仅验证正常写入返回值，未验证落库内容。见 [合并测试](fixtures/junit-cache/mysql/supplement/GeneratedRegressionTest.java)和[复查证据](fixtures/junit-cache/mysql/evidence.json)。

**依赖范围**。两组都使用本机缓存中的 org.jspecify:jspecify:1.0.0，锁定 SHA-256。jsoup 声明 1.0.1，另有未在缓存找到的 re2j 1.8。Spring 试验使用锁定的 Spring 6.2.8 和 Spring Data 3.4.7，未重建上游完整 Boot 依赖树。结论只适用于隔离编译实际用到的生产类和上述类路径。缓存唯一匹配不保证与上游构建等价。

## 开发验证

[公交计费仓库记录](fixtures/junit-cache/development/transit.json)涵盖嵌套辅助方法、对象属性、long 转换、兄弟模块、Spring 构造器注入和具名 Mockito 返回值。1 条本地候选未检出故障，静态补充 7、8、6 站后，7 站检出阈值偏移。初次编译缺少兄弟模块，补齐后仍无法访问私有构造器。两版均有唯一匹配工厂，改用 Trip.of 后重新审核，4 条执行，目标分支 2/2。验证了旧审批、过期目录令牌和未确认的失败入库均被拒绝，重复提交不会增加用例。

[标签格式开发记录](fixtures/junit-cache/development/labels.json)验证缺少 JavaParser 时按显式导入修复、源码不变、重新授权和下一版复用。开发脚本还检查了 FileUtils 有多个版本时不自动选择。早期尝试的 SLF4J 已被现有库提供，不能用于证明缺失类修复。

## 复核

在项目根目录执行以下命令。前四条只核对归档、源码摘要、回复、编译记录、方法状态和复用证据，不调用模型。最后两条还要求本机保留独立 Git 副本和原始归档。

```powershell
npm run test:junit-freeze
npm run test:junit-study
node scripts/check-lifecycle-followup.mjs
node scripts/check-business-study.mjs
node scripts/check-lifecycle-study.mjs --original
node scripts/check-lifecycle-followup.mjs --original
```

原票据、密钥不在随附证据里。归档保留 Jupiter 逐条状态、报告摘要、JaCoCo 计数和模型原文。原始临时 XML 在执行后删除，离线复核不会重跑未知生产代码，也不会证明第三方服务的身份。两批协议、模型输出和依赖环境不同，请勿合并计算通用成功率。

开发复测使用 `npm run test:junit-lifecycle` 和 `npm run test:junit-cache`。后者需要本项目 .local/m2 中有唯一 JavaParser 版本。把第一条输出的临时目录传给 `node scripts/check-junit-interfaces.mjs 目录 --execute` 可复查工作台和 MCP。Windows 上可以设置 PLAYWRIGHT_CHANNEL 为 msedge。旧研究可通过归档 v2 与原清单核对，原 v2 冻结脚本直接对比当前工作树时预期会报告版本差异。
