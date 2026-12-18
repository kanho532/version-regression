# JUnit 回归工作台验收

从[八步操作指南](JUNIT_LIFECYCLE.md)进入工作台。下列记录来自独立创建的配送业务 Git 仓库，用于检查操作流程。该仓库由脚本生成，不属于外部开源项目抽样，不能据此推算任意项目的生成成功率。

## 真实浏览器结果

[验收脚本](scripts/check-junit-workbench.mjs)每次新建三个提交、独立目录和审核档案。已有测试只调用同一类的另一个方法。工作台将其列为关联测试，仍允许为 `Dispatch.accept(Batch)` 新增用例。脚本通过表单配置嵌套对象、Mockito 行为、结果属性和独立预期，无需填写 JSON。

- 按约定，数量至少 5 件才能受理。DeepSeek 获得主题、4 至 6 的整数范围、布尔返回类型及 3 条预算。模型对 4 件的风险解释误读了下限。[审阅界面](fixtures/junit-workbench/model.png)单列模型推测和独立判据。
- 初稿尝试调用私有构造器，预检修复为 `Count.of(int)`。重新授权前没有执行生产代码。[最终 Java 源码](fixtures/junit-workbench/GeneratedRegressionTest.java)通过 Spring 注册 Mock，三个输入的断言依次为 false、true、true。
- [变更版本](fixtures/junit-workbench/failure.png)把大于等于改成大于，并增加负数分支。5 件时实际返回 false，新增 1 条稳定失败。JaCoCo 命中从 2/2 变为 3/4，覆盖率下降 25 个百分点。当前输入范围无法到达负数分支。
- 额外确认保留回归后，在 390 像素宽的浏览器中入库。下一轮自动推荐同组测试，复用相同源码后[恢复 1 条](fixtures/junit-workbench/recovery.png)，分支命中回到 2/2。核对[调用顺序](fixtures/junit-workbench/verified-ui.json)可见一次生成、两次执行、两次保存。截图由工作台重新打开两份真实执行记录取得。
- 切换版本或编辑表单会清除旧的审批与结果。缺少预期依据、条数超过输入组合时，当前表单会在本地提示。自动关联只提供线索，分支覆盖率表示本组测试在两个版本间的变化，不能据此计算原有测试套件加入新用例后的覆盖增量。

## 复验

完成工作台环境安装后，确保 Playwright 有可用浏览器。Windows 可在 PowerShell 选择本机 Edge。

```powershell
$env:PLAYWRIGHT_CHANNEL='msedge'
npm run test:junit-workbench
npm run test:junit-lifecycle
npm run test:junit-business
npm run test:web
npm run test:junit-freeze
```

默认的工作台验收在本地生成。已配置凭据、同意发送上述测试数据并承担模型调用费用时可运行 `npm run test:junit-workbench -- --allow-remote`。每次运行在 `.local` 的独立目录保留截图和结果，实际模型输出可能不同。

[本次清单](junit-workbench-freeze.json)记录工作台版本。历史实验用各自的[原始清单和快照](JUNIT_LIFECYCLE_RESULTS.md)复核，包括[缓存修复版本](fixtures/junit-cache/source-v3-cache.json.gz)。
