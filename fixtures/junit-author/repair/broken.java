import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;

public class GeneratedRegressionTest {
    @Test
    void testCost10() throws Exception {
        try (var context = new org.springframework.context.annotation.AnnotationConfigApplicationContext()) {
            var mock0 = org.mockito.Mockito.mock(routing.Price.class);
            context.registerBean("mock0", routing.Price.class, () -> mock0, d -> d.setPrimary(true));
            context.register(routing.Quote.class);
            context.refresh();
            var subject = context.getBean(routing.Quote.class);
            var s = routing.Span.unavailable(10);
            var route = new routing.Route(s);
            org.mockito.Mockito.when(mock0.rate(10)).thenReturn(10);
            assertEquals(1, subject.calculate(route));
        }
    }
}
