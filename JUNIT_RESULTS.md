# 陌生 Java 项目独立验收记录

2026-12-15，Windows、Node.js 22、JDK 23、JUnit Console 1.12.2。按[预先写定的协议](JUNIT_HOLDOUT.md)完成一次小样本故障注入实验。**18 个生成方法均可编译执行，3 个注入错误都被发现。静态补测新增 0 条。** 这组结果只支持“受限模型方法与独立断言可以工作”。复杂业务分支分析仍有明显缺口。

## 验收结果

B 是上游提交，H 是本地单点故障，F 是恢复 B 的整个 Git 树后创建的新提交。没有向上游提交变更。编译时只从生产源码目录提取普通 Java 文件，不读取已有测试内容，不执行项目构建和测试脚本。

| 上游项目及固定提交 | B 通过 | H 通过 | F 通过 | 触发回归的模型输入 | 预期与 H 实际结果 |
| --- | ---: | ---: | ---: | --- | --- |
| [ZXing](https://github.com/zxing/zxing/tree/f0f1a94439db0300ff0c4618f4e0a41aa630aeac) | 6/6 | 5/6 | 6/6 | `06378947` | `063780000097` 与 `06378000097` |
| [Apache Commons IO](https://github.com/apache/commons-io/tree/290d72eda9152d1e11b79d48453908ff3f6b9897) | 6/6 | 5/6 | 6/6 | `~` | 2 与 1 |
| [TheAlgorithms/Java](https://github.com/TheAlgorithms/Java/tree/31d5018fef31b50ecb7de980a5a920901583c0e0) | 6/6 | 5/6 | 6/6 | 1 | false 与 true |

每个项目均完成 B→H、H→F 两次双版本运行。共独立编译 12 次，启动 24 个 Jupiter JVM。H 在前后两对中都有执行。每侧两轮逐项结果相同，无跳过、执行异常和波动。18 个唯一方法中 3 个触发回归，3 个在 F 恢复。B 与 F 各有 0/18 条误报，两者生产代码相同，不能算作两组独立样本。每个项目的复用与首次执行使用完全相同的 Java 文件。

## 模型的实际贡献

模型为 `deepseek-flash`。它根据匿名化业务概念、参数域、返回类型和数量撰写受限 Java 方法。模型未收到生产源码、类名、故障、旧测试或独立判据。程序验证模型输出，用本地规则替换 EXPECTED 和 Subject.call，并按校验后的参数重新生成可编译源码。预期由人工建立的规则提供。

| 项目 | 发出请求 | 首次请求 | 首份有效响应 | 输入 / 输出 token | 成功请求耗时 |
| --- | ---: | --- | --- | ---: | ---: |
| ZXing | 1 | 成功 | 6 条，未修订 | 380 / 1523 | 5.31 秒 |
| Commons IO | 2 | 无 HTTP 响应记录 | 6 条，未修订 | 344 / 833 | 3.50 秒 |
| TheAlgorithms | 3 | 无 HTTP 响应记录 | 6 条，未修订 | 298 / 1348 | 5.10 秒 |

首次网络请求成功 1/3。3 次服务请求失败均无可用回复及用量，保留失败记录后重试，同一项目请求摘要一致。共收到 3 份有效回复，首份内容校验通过 3/3，无格式修复、人工补写或挑选多份响应。可见消耗合计 **4726 token**，失败请求是否计费未知，无法据此确定实际金额。

模型理由存在事实错误。例如 ZXing 的末位 9 用例声称插入五个零，按展开规则应为四个零。原始理由保存在证据中，没有用于计算预期。若让模型同时决定断言，该错误可能导致误报。

## 分支、独立预期与局限

| 项目 | 可静态求值 / 跳过 | 已命中目标 / 加入建议后 | 独立判据与故障 |
| --- | ---: | ---: | --- |
| ZXing | 1 / 5 | 2 / 2 | 按 [UPC-E 展开位置表](https://tools.tnaado.ca/barcode/upc-e-to-upc-a-converter/)建立 20 个可选输入和展开表达式。第 4 组少补一个零。数组元素作为 switch 选择器未能求值。 |
| Commons IO | 0 / 35 | 0 / 0 | 按[公开路径前缀语义](https://commons.apache.org/proper/commons-io/apidocs/org/apache/commons/io/FilenameUtils.html)手列 15 个输入的前缀长度。单独的波浪号漏算隐式分隔符。首个 null 守卫无法解释，后续依赖该守卫的条件全部被跳过。 |
| TheAlgorithms | 7 / 4 | 16 / 16 | 用埃氏筛法独立建立 −50 至 150 的素数表。最低阈值从 2 改为 1。循环局部变量不可求值。 |

这里统计的是两版合并的静态条件及其结果目标，包含按遍历位置配对的条件分歧，不是 JaCoCo 分支覆盖率。三项合计 8 条可求值、44 条跳过，不能证明分析器普遍适用于复杂业务。开发阶段曾用单独的临时仓库发现阈值偏移漏检，并加入两版同一输入的条件差异搜索。该开发结果未计入本次验收。此次没有用陌生项目反调程序。

样本由人工挑选，限 JDK 可编译、静态、可独立规定预期的纯函数。故障为人工注入，实际生产缺陷检出率未知。枚举域、方法选择、风险审核和断言需要人工投入。无法排除模型预训练见过公开源码。检索公开资料时曾出现 Commons IO 另一方法 byteCountToDisplaySize 的测试片段，因此排除该方法。未打开或利用验收方法的上游测试。后续若扩展求值能力，应使用新开发材料和新一批留出项目另行计分。

## 可核对材料

- 在首次读取上游源码前，于香港时间 12:12:41 保存[冻结清单](junit-freeze.json)。清单 SHA-256 为 `371214933284d3f5a3907289ac858debf0f68d5da74ce59fd6d80a3c04ffdc7a`。验收后 26 个文件均匹配。源文件哈希统一 LF。这是本地记录，没有外部时间戳认证。
- [构造故障及独立规则的脚本](scripts/prepare-junit-study.mjs)只用于评测。各证据文件包含 B/H/F 提交、规则摘要、请求摘要、候选、生成源码摘要、执行编号、两轮 XML 摘要和逐方法结果。
- ZXing 的 [JUnit 源码](fixtures/junit-study/zxing/GeneratedRegressionTest.java) 和 [记录](fixtures/junit-study/zxing/evidence.json)，Commons IO 的 [JUnit 源码](fixtures/junit-study/io/GeneratedRegressionTest.java) 和 [记录](fixtures/junit-study/io/evidence.json)，TheAlgorithms 的 [JUnit 源码](fixtures/junit-study/alg/GeneratedRegressionTest.java) 和 [记录](fixtures/junit-study/alg/evidence.json)。
- `node scripts/check-junit-evidence.mjs` 只需本地依赖，重建候选绑定、核验摘要及逐项结果的一致性，不重新执行上游代码。`node scripts/verify-junit-study.mjs` 另需本次 `.local/junit-check` 下的 Git 对象、计划、运行归档和原始模型记录。两者均不调用远程模型。
- 如需从头复现，在新目录按上述三个 B 提交分别准备 `.local/junit-check/zxing`、`io` 和 `alg`，保持 HEAD 指向 B，执行 `node scripts/prepare-junit-study.mjs`。脚本在这些独立仓库中创建 `vr-study-H` 和 `vr-study-F` 标签。把各证据文件的 proposal 对象保存为独立 JSON，以生成的 `项目名-evidence/spec.json` 作规则文件，按[操作说明](JUNIT_AI.md)使用 `--candidate` 重放。离线重放仅检验已保存的输入与断言，不计作新的真实模型调用。
