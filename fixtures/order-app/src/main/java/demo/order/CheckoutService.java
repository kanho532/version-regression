package demo.order;

import java.math.BigDecimal;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

final class CheckoutService {
    private final DiscountPolicy policy = new DiscountPolicy();
    private final Map<String, Order> orders = new ConcurrentHashMap<>();

    Order place(BigDecimal unitPrice, int quantity) {
        var order = new Order(UUID.randomUUID().toString(), policy.total(unitPrice, quantity));
        orders.put(order.id(), order);
        return order;
    }

    Order find(String id) {
        return orders.get(id);
    }

    record Order(String id, BigDecimal total) {}
}
