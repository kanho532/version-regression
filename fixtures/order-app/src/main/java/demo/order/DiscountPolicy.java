package demo.order;

import java.math.BigDecimal;
import java.math.RoundingMode;

final class DiscountPolicy {
    BigDecimal total(BigDecimal unitPrice, int quantity) {
        ExecutionProbe.capture();
        return unitPrice.multiply(BigDecimal.valueOf(quantity))
                .multiply(new BigDecimal("0.90")).setScale(2, RoundingMode.HALF_UP);
    }
}
