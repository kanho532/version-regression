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

最后一个命令只打印提交信息和外发摘要。确认后添加 `--allow-remote` 请求 DeepSeek V4 Pro。每个项目独立落盘到 .local/scalar-study，已存在的首轮结果不会被覆盖。
