import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;

public class GeneratedRegressionTest {
    @Test
    void testWelcomeDefault() throws Exception {
        try (var context = new org.springframework.context.annotation.AnnotationConfigApplicationContext()) {
            context.register(com.example.testingweb.GreetingService.class);
            context.register(com.example.testingweb.GreetingController.class);
            context.refresh();
            var subject = context.getBean(com.example.testingweb.GreetingController.class);
            assertEquals("Hello, World", subject.greeting());
        }
    }
}
