import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { git, root, writeJson } from './runtime.mjs';

const targetDir = process.argv[2]
  ? resolve(process.argv[2])
  : join(root, '.local', 'defense-billing');

const catalogPath = join(targetDir, 'catalog.json');
const registryPath = process.env.REGRESSION_PROJECTS || join(root, '.local', 'projects.json');
const readJson = file => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const registry = existsSync(registryPath) ? readJson(registryPath) : [];
if (!Array.isArray(registry) || registry.some(p => !p?.id || !p.repo || !p.catalog)) {
  throw Error('项目登记文件无效，已停止，原文件保留');
}
const registered = registry.find(p => p.id === 'defense-billing');
if (registered && (resolve(root, registered.repo) !== targetDir || resolve(root, registered.catalog) !== catalogPath)) {
  throw Error('defense-billing 已登记到其他位置，已保留原登记和目录。请用选项 2 启动工作台。');
}

function registerDemo() {
  const commits = {};
  for (const tag of ['v1.0-baseline', 'v1.1-buggy', 'v1.2-fixed']) {
    commits[tag] = git(targetDir, 'rev-parse', '--verify', 'refs/tags/' + tag + '^{commit}').trim();
  }
  if (!registered) {
    mkdirSync(dirname(registryPath), { recursive: true });
    const temp = registryPath + '.' + randomUUID() + '.tmp';
    writeFileSync(temp, JSON.stringify([...registry, {
      id: 'defense-billing', repo: targetDir, catalog: catalogPath
    }], null, 2) + '\n', { flag: 'wx' });
    renameSync(temp, registryPath);
  }
  console.log(JSON.stringify({ projectId: 'defense-billing', repo: targetDir, catalog: catalogPath, commits }, null, 2));
}

if (existsSync(targetDir)) {
  if (!existsSync(join(targetDir, '.git')) || !existsSync(join(targetDir, 'pom.xml')) ||
      !existsSync(catalogPath) || !Array.isArray(readJson(catalogPath).cases)) {
    throw Error('目录已存在且不是完整的演示仓库，已保留所有文件。请检查 ' + targetDir);
  }
} else {
  mkdirSync(dirname(targetDir), { recursive: true });
  mkdirSync(targetDir);
  generateDemo();
}
registerDemo();

function generateDemo() {
git(targetDir, 'init', '-q');

// 复用离线可构建的统一 Maven + JUnit 5.11.4 + Surefire 3.2.5 POM，确保答辩现场断网也能跑 Maven
const pom = `<?xml version="1.0" encoding="UTF-8"?>
<project xmlns="http://maven.apache.org/POM/4.0.0"
         xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
         xsi:schemaLocation="http://maven.apache.org/POM/4.0.0 https://maven.apache.org/xsd/maven-4.0.0.xsd">
  <modelVersion>4.0.0</modelVersion>
  <groupId>demo.defense</groupId>
  <artifactId>defense-billing</artifactId>
  <version>1.0.0</version>
  <properties>
    <project.build.sourceEncoding>UTF-8</project.build.sourceEncoding>
    <maven.compiler.release>17</maven.compiler.release>
  </properties>
  <dependencies>
    <dependency>
      <groupId>org.junit.jupiter</groupId>
      <artifactId>junit-jupiter</artifactId>
      <version>5.11.4</version>
      <scope>test</scope>
    </dependency>
  </dependencies>
  <build>
    <plugins>
      <plugin>
        <groupId>org.apache.maven.plugins</groupId>
        <artifactId>maven-compiler-plugin</artifactId>
        <version>3.14.1</version>
      </plugin>
      <plugin>
        <groupId>org.apache.maven.plugins</groupId>
        <artifactId>maven-surefire-plugin</artifactId>
        <version>3.2.5</version>
      </plugin>
    </plugins>
  </build>
</project>
`;

const mainDir = join(targetDir, 'src', 'main', 'java', 'billing');
const testDir = join(targetDir, 'src', 'test', 'java', 'billing');
mkdirSync(mainDir, { recursive: true });
mkdirSync(testDir, { recursive: true });
writeFileSync(join(targetDir, 'pom.xml'), pom);

const orderRequest = `package billing;

/**
 * 结算请求：所有金额单位均为分（整数）。
 * memberTier: 0=普通会员, 1=银卡会员, 2=金卡会员
 */
public record OrderRequest(long amountCents, int quantity, int memberTier, long couponCents) {
    public OrderRequest {
        if (amountCents < 0 || quantity <= 0 || memberTier < 0 || memberTier > 2 || couponCents < 0) {
            throw new IllegalArgumentException("Invalid order request parameters");
        }
    }
}
`;

const taxCalculator = `package billing;

/** 独立税费模块（用于演示影响分析时不误选无关类） */
public class TaxCalculator {
    public long vatCents(long netAmountCents) {
        if (netAmountCents <= 0) {
            return 0;
        }
        return (netAmountCents * 6 + 50) / 100;
    }
}
`;

const billingFacade = `package billing;

/**
 * 顶层结算门面（v1.0 到 v1.2 本文件始终未修改，用于演示跨类反向依赖传播）。
 */
public class BillingFacade {
    private final DiscountEngine discountEngine;
    private final TaxCalculator taxCalculator;

    public BillingFacade() {
        this(new DiscountEngine(new RoundingPolicy()), new TaxCalculator());
    }

    public BillingFacade(DiscountEngine discountEngine, TaxCalculator taxCalculator) {
        this.discountEngine = discountEngine;
        this.taxCalculator = taxCalculator;
    }

    /** 计算最终应付金额（含折扣、优惠券与 50% 封顶底线，不含税） */
    public long checkoutPayableCents(OrderRequest request) {
        return discountEngine.netPayable(request);
    }

    /** 计算含税应付总额 */
    public long checkoutWithTaxCents(OrderRequest request) {
        long net = discountEngine.netPayable(request);
        return net + taxCalculator.vatCents(net);
    }

    public long estimateTaxCents(long netAmountCents) {
        return taxCalculator.vatCents(netAmountCents);
    }
}
`;

const roundingBaseline = `package billing;

import java.math.BigDecimal;
import java.math.RoundingMode;

/** 金额折算与舍入策略：万分比费率（如 9000 表示 90% 实付），四舍五入精确到分。 */
public class RoundingPolicy {
    public long applyRate(long amountCents, int payableBps) {
        return BigDecimal.valueOf(amountCents)
                .multiply(BigDecimal.valueOf(payableBps))
                .divide(BigDecimal.valueOf(10000), 0, RoundingMode.HALF_UP)
                .longValueExact();
    }
}
`;

const discountBaseline = `package billing;

/**
 * 折扣与优惠券计算引擎：
 * 1. 满 3 件享阶梯折扣：普通 90%、银卡 85%、金卡 80%；未满 3 件按原价。
 * 2. 折后扣减优惠券金额。
 * 3. 安全底线：总优惠不得超过原价的 50%（即最终实付不得低于原价的一半，向上取整），防叠加薅羊毛。
 */
public class DiscountEngine {
    private final RoundingPolicy roundingPolicy;

    public DiscountEngine(RoundingPolicy roundingPolicy) {
        this.roundingPolicy = roundingPolicy;
    }

    public long netPayable(OrderRequest request) {
        int payableBps = 10000;
        if (request.quantity() >= 3) {
            payableBps = switch (request.memberTier()) {
                case 2 -> 8000;
                case 1 -> 8500;
                default -> 9000;
            };
        }
        long afterTier = roundingPolicy.applyRate(request.amountCents(), payableBps);
        long afterCoupon = Math.max(0L, afterTier - request.couponCents());
        long minFloor = (request.amountCents() + 1) / 2;
        return Math.max(minFloor, afterCoupon);
    }
}
`;

// 已有测试：只覆盖常规金额与常规叠加，无法发现 v1.1 中的两个隐蔽漏洞！
const existingTests = `package billing;

import static org.junit.jupiter.api.Assertions.assertEquals;
import org.junit.jupiter.api.Test;

public class BillingFacadeTest {
    private final BillingFacade facade = new BillingFacade();

    @Test
    void regularOrderWithoutDiscount() {
        assertEquals(2000L, facade.checkoutPayableCents(new OrderRequest(2000, 1, 0, 0)));
    }

    @Test
    void goldMemberBulkOrderWithSmallCoupon() {
        // 原价 10000 分，金卡 8 折 = 8000 分，减 500 分券 = 7500 分（未触发 50% 封顶，且无小数舍入）
        assertEquals(7500L, facade.checkoutPayableCents(new OrderRequest(10000, 3, 2, 500)));
    }

    @Test
    void taxCalculationRemainsIndependent() {
        assertEquals(600L, facade.estimateTaxCents(10000));
    }
}
`;

const taxTests = `package billing;

import static org.junit.jupiter.api.Assertions.assertEquals;
import org.junit.jupiter.api.Test;

public class TaxCalculatorTest {
    @Test
    void computesSixPercentVat() {
        TaxCalculator calc = new TaxCalculator();
        assertEquals(60L, calc.vatCents(1000));
        assertEquals(0L, calc.vatCents(0));
    }
}
`;

function commit(message, tag) {
  git(targetDir, 'add', '-A');
  git(targetDir, '-c', 'user.name=DefenseDemo', '-c', 'user.email=demo@example.invalid',
    '-c', 'commit.gpgsign=false', 'commit', '-qm', message);
  git(targetDir, 'tag', tag);
}

// === Commit 1: v1.0-baseline ===
writeFileSync(join(mainDir, 'OrderRequest.java'), orderRequest);
writeFileSync(join(mainDir, 'TaxCalculator.java'), taxCalculator);
writeFileSync(join(mainDir, 'BillingFacade.java'), billingFacade);
writeFileSync(join(mainDir, 'RoundingPolicy.java'), roundingBaseline);
writeFileSync(join(mainDir, 'DiscountEngine.java'), discountBaseline);
writeFileSync(join(testDir, 'BillingFacadeTest.java'), existingTests);
writeFileSync(join(testDir, 'TaxCalculatorTest.java'), taxTests);
commit('v1.0: initial billing facade with tier discount, coupon floor and HALF_UP rounding', 'v1.0-baseline');

// === Commit 2: v1.1-buggy（重构性能优化时引入两个极隐蔽漏洞） ===
// 隐蔽漏洞 1：RoundingPolicy 为减少 BigDecimal 分配改用整数除法，丢掉了 +5000 四舍五入，导致 .5 分临界金额少收 1 分
const roundingBuggy = `package billing;

/** 金额折算与舍入策略（重构为无装箱整数运算以提升吞吐）。 */
public class RoundingPolicy {
    public long applyRate(long amountCents, int payableBps) {
        return (amountCents * payableBps) / 10000L;
    }
}
`;

// 隐蔽漏洞 2：DiscountEngine 重构时把 50% 底线保护放到了扣券之前，导致“高折扣+大额券”突破 50% 底线！
const discountBuggy = `package billing;

/**
 * 折扣与优惠券计算引擎（重构底线保护逻辑）。
 */
public class DiscountEngine {
    private final RoundingPolicy roundingPolicy;

    public DiscountEngine(RoundingPolicy roundingPolicy) {
        this.roundingPolicy = roundingPolicy;
    }

    public long netPayable(OrderRequest request) {
        int payableBps = 10000;
        if (request.quantity() >= 3) {
            payableBps = switch (request.memberTier()) {
                case 2 -> 8000;
                case 1 -> 8500;
                default -> 9000;
            };
        }
        long afterTier = roundingPolicy.applyRate(request.amountCents(), payableBps);
        long minFloor = (request.amountCents() + 1) / 2;
        long protectedTier = Math.max(minFloor, afterTier);
        return Math.max(0L, protectedTier - request.couponCents());
    }
}
`;

writeFileSync(join(mainDir, 'RoundingPolicy.java'), roundingBuggy);
writeFileSync(join(mainDir, 'DiscountEngine.java'), discountBuggy);
commit('v1.1: optimize rounding arithmetic and refactor discount floor check', 'v1.1-buggy');

// === Commit 3: v1.2-fixed（修复上述两个隐蔽漏洞） ===
const roundingFixed = `package billing;

/** 金额折算与舍入策略（保留高性能整数运算并恢复 HALF_UP 四舍五入）。 */
public class RoundingPolicy {
    public long applyRate(long amountCents, int payableBps) {
        return (amountCents * payableBps + 5000L) / 10000L;
    }
}
`;

writeFileSync(join(mainDir, 'RoundingPolicy.java'), roundingFixed);
writeFileSync(join(mainDir, 'DiscountEngine.java'), discountBaseline);
commit('v1.2: restore HALF_UP rounding and enforce 50% minimum payable floor after coupon', 'v1.2-fixed');

// 写入配套用例目录，供“新建分析 / 推荐计划 / 计划历史”模块直接使用
writeJson(catalogPath, {
  cases: [
    {
      id: 'TC-BILL-REGULAR',
      title: '常规无折扣订单结算',
      revision: 1,
      junit: 'billing.BillingFacadeTest#regularOrderWithoutDiscount',
      types: ['billing.BillingFacade']
    },
    {
      id: 'TC-BILL-GOLD',
      title: '金卡满三件叠小额优惠券结算',
      revision: 1,
      junit: 'billing.BillingFacadeTest#goldMemberBulkOrderWithSmallCoupon',
      types: ['billing.BillingFacade']
    },
    {
      id: 'TC-TAX-ONLY',
      title: '独立税费计算对照用例',
      revision: 1,
      junit: 'billing.TaxCalculatorTest#computesSixPercentVat',
      types: ['billing.TaxCalculator']
    }
  ]
});

}
