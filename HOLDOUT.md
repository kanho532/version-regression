# 两个公开项目的固定预算评测

## 运行前约定

验证首次接入、没有预置用例绑定时，规划器能否设计出能检错的输入。下列仓库未参与此前的功能开发与调试。固定项目和版本后，仅查阅方法签名、业务语义及可实施的注入位置。输入生成前不运行目标方法。保留第一次生成与至多一次格式修订，不能因漏检重新抽样。两个项目均有上游测试源码，本实验不导入或展示给模型。

| 任务 | 上游代码与版本 | 独立规则 | 合法输入范围 |
|---|---|---|---|
| 数值计算 | [Apache Commons Numbers 1.2](https://github.com/apache/commons-numbers/blob/77f715769e4039acb4babd9add80b78a06ca7279/commons-numbers-combinatorics/src/main/java/org/apache/commons/numbers/combinatorics/Factorial.java#L225) | 使用 BigInt 从 2 逐项相乘，空积为 1 | 0 至 20 |
| 公历日期 | [ThreeTenBP 1.6.8](https://github.com/ThreeTen/threetenbp/blob/87e0c99b68de00239febbceb351be03921a098d1/src/main/java/org/threeten/bp/Year.java#L286) | 通过 JS 的 UTC 2 月 29 日是否仍为当月第 29 日判定 | 1583 至 2400 年 |

两个固定 Git 树均未发现以 openapi 或 swagger 命名的 JSON 或 YAML 契约。方法与需求由实验者指定。程序核对源码文件、签名、位置和提交。只对外发送独立编写的函数概念、整数范围、统一的字段名及规划指令。模型看不到项目名、源码、补丁、既有用例、故障清单或计算结果。

## 故障与对照

在本地临时副本对每个项目分别应用三个独立的单点改动。每次从固定上游源码重新开始，不叠加故障。完整替换条件固定于 scripts/scalar-protocol.mjs。所有故障均为人工注入，不计为上游缺陷。

| 编号 | 行为变化 |
|---|---|
| N1 | 零被排除在合法阶乘输入之外 |
| N2 | 上限 20 被错误拒绝 |
| N3 | 返回值被缩窄成 32 位整数 |
| C1 | 忽略整百年例外 |
| C2 | 忽略整四百年例外 |
| C3 | 将四年周期错误地缩短为两年 |

空目录仅执行已有用例筛选时，记录为未执行。等距规则组含两端点，在闭区间内取 8 个等间距位置并四舍五入。模型组每项目恰好 8 个不同输入，原始首稿和校验结果分开记录。未通过的草稿不能执行，不计为成功。首次合格时校验前后是同一组输入，不人为制造两个独立实验。模型不选择命令、测试代码或预期结果。

在临时目录编译固定源码，使用同一 JUnit 执行模板对上游版和三个注入版运行相同输入，独立重复两轮。每种策略按相同输入预算统计。上游通过且注入版两轮在同一输入上稳定违反规则才记为检出。合法输入触发产品参数异常视作违反需求。构建、加载、测试框架或归档异常均不计为检出。

- 检出率按独立故障去重，单项目分母 3，合计分母 6。
- 健康对照误报率按已核对的上游正常输入计数。每组总预算为 16 个不同的项目与输入组合。遇到上游异常须先人工核实，无法核实列为待判定。
- 报告模型生成轮数、耗时、token 用量与可核对的费用。没有账单的金额不能声称实际扣费。按轮次、项目、规则与输入保留证据。
- 固定两个项目、两项标量规则和六个注入点的结果无法代表所有软件。该实验不衡量 Spring 部署、动态网站能力、真实上游故障检出率或完全自动推导业务需求的能力。

## 固定仓库并审查输入

```powershell
git clone --depth 1 --no-checkout --branch rel/commons-numbers-1.2 https://github.com/apache/commons-numbers.git .local/holdout-numbers
git clone --depth 1 --no-checkout --branch v1.6.8 https://github.com/ThreeTen/threetenbp.git .local/holdout-calendar
node scripts/check-scalar-protocol.mjs
node scripts/prepare-scalar.mjs
```

最后一个命令只打印提交信息和外发摘要。确认后添加 `--allow-remote` 请求当前内置的 DeepSeek V4.1 Flash。首次实验使用 V4 Pro，重新生成的计划应单独统计。每个项目独立落盘到 .local/scalar-study，已存在的首轮结果不会被覆盖。

## 首次运行结果

实验协议在 [815900b](https://github.com/kanho532/version-regression/commit/815900bd97a94e5e7f7c849e5827ed3e8966e3f0) 固定。使用真实 DeepSeek V4 Pro 服务，两个首稿均一次通过，没有调用修订服务。首稿的标题和风险只用于解释输入。例如 1700 和 2100 的标题有歧义，判定只使用独立 UTC 日历。没有使用模拟响应、项目已有测试或模型提供的预期值。

| 策略 | 阶乘 N1 至 N3 | 日期 C1 至 C3 | 故障检出率 | 上游健康对照误报 |
|---|---|---|---|---|
| 无预置用例，仅推荐 | 未执行 | 未执行 | 不适用 | 不适用 |
| 每项目 8 个等距输入 | 3/3 | 3/3 | 6/6（100%） | 0/16 |
| 每项目 8 个模型输入 | 3/3 | 2/3 | 5/6（83.3%） | 0/16 |

- 模型选择的年份为 1583、1584、1600、1700、2000、2004、2100、2400。两个世纪平年均可检出 C1。但这八个数里，所有偶数都能被 4 整除。C3 将四年周期改为两年，模型组完全漏检。等距组中的 2050 年在基线返回 false，C3 两次返回 true。
- 阶乘组以 20 为例，独立预期和上游均为 2432902008176640000。N2 抛出参数异常，N3 返回 -2102132736。两组均发现这两处问题。
- 8 个版本快照各启动两次 JVM，每次执行两组共 16 个 JUnit 方法，合计 256 次。重复执行只检查稳定性。实际独立注入点为 6 个。两组共享部分输入，不能把健康对照合并为 32 个独立样本。
- 该结果表明结构校验通过且命中上下限，仍可能漏掉语义分区。小样本不能证明哪个策略普遍更好。后续补测须单列，不能更改首轮结果。

| 模型调用 | 输入 token | 输出 token | 合计 | 生成耗时 |
|---|---:|---:|---:|---:|
| [阶乘](fixtures/scalar-study/numbers.json) | 447 | 1724 | 2171 | 19.476 秒 |
| [日期](fixtures/scalar-study/calendar.json) | 452 | 2975 | 3427 | 29.182 秒 |
| 两次合计 | 899 | 4699 | 5598 | 48.658 秒 |

按[官方价格表](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/)的 V4 Pro 输入每百万 0.15 至 9 元、输出每百万 13.5 至 27 元估算，两次合计约 0.064 至 0.135 元人民币。缓存命中明细和账单未留存，不能确定实际扣费。等距策略和重放不调用模型。

## 核验和重放

[脱敏结果](fixtures/scalar-study/results.json)保存每个输入、预期值、两轮观察、失败方法、源码摘要与原始 XML 摘要。公开文件只能复算结果，独立复现需重新运行 Java。原始报告可能包含本机路径，保留在本机。

1. 安装 Node.js 20 以上并运行 `npm ci`。运行 `npm run test:holdout` 离线复算，包含缺失证据、重复报告、非稳定失败和基线异常的反例测试。
2. 重放需要前述两个固定仓库、JDK（首轮使用 23.0.1）、tar 和 [JUnit Console 1.12.2](https://repo.maven.apache.org/maven2/org/junit/platform/junit-platform-console-standalone/1.12.2/junit-platform-console-standalone-1.12.2.jar)。将 jar 原名存到 .local/tools。程序检查 SHA-256 并使用固定计划，仅读取指定提交的生产代码，关闭注解处理，不调用项目构建脚本。仅在信任上游代码的环境运行。
3. 运行 `npm run replay:holdout`，保存输出中的 Evidence 目录。用 `npm run test:holdout -- 该目录` 核对该次 XML、日志、生成的测试模板和首次公开观察。不同运行的时间和 XML 哈希会变化。
4. 新的模型调用只写入 .local/scalar-study，不能替换已发表的两个首稿。研究新策略应使用单独实验编号。
