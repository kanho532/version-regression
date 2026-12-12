package demo.order;

import java.math.BigDecimal;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;

class CheckoutTest {
    private final CheckoutService service = new CheckoutService();

    @Test
    void availableStock() {
        assertEquals(12, new InventoryService().stock());
    }

    @Test
    void roundsAfterSum() {
        var order = service.place(new BigDecimal("0.05"), 2);
        assertEquals(new BigDecimal("0.09"), service.find(order.id()).total());
    }

    @Test
    void ordinaryOrder() {
        var order = service.place(new BigDecimal("1.00"), 2);
        assertEquals(new BigDecimal("1.80"), service.find(order.id()).total());
    }
}
