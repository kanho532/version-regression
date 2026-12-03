package demo.order;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.math.BigDecimal;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;

public final class CheckoutServer {
    private final CheckoutService checkout = new CheckoutService();

    private static final String PAGE = """
            <!doctype html>
            <html lang="en">
            <head><meta charset="utf-8"><title>Checkout test store</title></head>
            <body>
              <h1>Checkout</h1>
              <label>Unit price <select id="price">
                <option value="0.05">0.05</option><option value="1.00">1.00</option>
              </select></label>
              <button type="button" id="checkout">Place order</button>
              <p>Order ID: <output data-testid="order-id"></output></p>
              <p>Order total: <output data-testid="order-total"></output></p>
              <script>
                document.querySelector('#checkout').addEventListener('click', async () => {
                  const price = document.querySelector('#price').value;
                  const response = await fetch('/api/orders?price=' + encodeURIComponent(price),
                    { method: 'POST' });
                  if (!response.ok) return;
                  const order = await response.json();
                  document.querySelector('[data-testid="order-id"]').textContent = order.id;
                  document.querySelector('[data-testid="order-total"]').textContent = order.total;
                });
              </script>
            </body>
            </html>
            """;

    public static void main(String[] args) throws IOException {
        var application = new CheckoutServer();
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> reply(exchange, 200, "text/html", PAGE));
        server.createContext("/api/orders", application::orders);
        server.createContext("/api/stock", exchange ->
                reply(exchange, 200, "application/json", "{\"stock\":" + new InventoryService().stock() + "}"));
        server.createContext("/_version", exchange -> reply(exchange, 200, "text/plain", args[0]));
        server.start();
        System.out.println("READY " + server.getAddress().getPort());
    }

    private void orders(HttpExchange exchange) throws IOException {
        var path = exchange.getRequestURI().getPath();
        var method = exchange.getRequestMethod();
        if (method.equals("POST") && path.equals("/api/orders")) {
            var query = exchange.getRequestURI().getRawQuery();
            if (!"price=0.05".equals(query) && !"price=1.00".equals(query)) {
                reply(exchange, 400, "text/plain", "Invalid test price");
                return;
            }
            var purchase = checkout.place(new BigDecimal(query.substring("price=".length())), 2);
            sendOrder(exchange, purchase, 201);
            return;
        }
        if (method.equals("GET") && path.startsWith("/api/orders/")) {
            var purchase = checkout.find(path.substring("/api/orders/".length()));
            if (purchase != null) {
                sendOrder(exchange, purchase, 200);
                return;
            }
        }
        reply(exchange, 404, "text/plain", "Order not found");
    }

    private static void sendOrder(HttpExchange exchange, CheckoutService.Order order, int status) throws IOException {
        var body = "{\"id\":\"" + order.id() + "\",\"total\":\"" + order.total().toPlainString()
                + "\",\"totalCents\":" + order.total().movePointRight(2).intValueExact() + "}";
        reply(exchange, status, "application/json", body);
    }

    private static void reply(HttpExchange exchange, int status, String contentType, String body) throws IOException {
        var bytes = body.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", contentType + "; charset=utf-8");
        exchange.sendResponseHeaders(status, bytes.length);
        try (var output = exchange.getResponseBody()) {
            output.write(bytes);
        } finally {
            exchange.close();
        }
    }
}
