import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;

public class GeneratedRegressionTest {
    @Test
    void testEmptyWelcome() throws Exception {
        try (var context = new org.springframework.context.annotation.AnnotationConfigApplicationContext()) {
            com.example.multimodule.service.ServiceProperties value1 = new com.example.multimodule.service.ServiceProperties();
            value1.setMessage("");
            context.getBeanFactory().registerSingleton("fixture0", value1);
            context.register(com.example.multimodule.service.MyService.class);
            context.refresh();
            var subject = context.getBean(com.example.multimodule.service.MyService.class);
            assertEquals("", subject.message());
        }
    }

    @Test
    void testSingleSpace() throws Exception {
        try (var context = new org.springframework.context.annotation.AnnotationConfigApplicationContext()) {
            com.example.multimodule.service.ServiceProperties value1 = new com.example.multimodule.service.ServiceProperties();
            value1.setMessage(" ");
            context.getBeanFactory().registerSingleton("fixture0", value1);
            context.register(com.example.multimodule.service.MyService.class);
            context.refresh();
            var subject = context.getBean(com.example.multimodule.service.MyService.class);
            assertEquals(" ", subject.message());
        }
    }

    @Test
    void testLowercaseWelcome() throws Exception {
        try (var context = new org.springframework.context.annotation.AnnotationConfigApplicationContext()) {
            com.example.multimodule.service.ServiceProperties value1 = new com.example.multimodule.service.ServiceProperties();
            value1.setMessage("welcome");
            context.getBeanFactory().registerSingleton("fixture0", value1);
            context.register(com.example.multimodule.service.MyService.class);
            context.refresh();
            var subject = context.getBean(com.example.multimodule.service.MyService.class);
            assertEquals("welcome", subject.message());
        }
    }

    @Test
    void testUppercaseWelcome() throws Exception {
        try (var context = new org.springframework.context.annotation.AnnotationConfigApplicationContext()) {
            com.example.multimodule.service.ServiceProperties value1 = new com.example.multimodule.service.ServiceProperties();
            value1.setMessage("Welcome");
            context.getBeanFactory().registerSingleton("fixture0", value1);
            context.register(com.example.multimodule.service.MyService.class);
            context.refresh();
            var subject = context.getBean(com.example.multimodule.service.MyService.class);
            assertEquals("Welcome", subject.message());
        }
    }

    @Test
    void testPaddedWelcome() throws Exception {
        try (var context = new org.springframework.context.annotation.AnnotationConfigApplicationContext()) {
            com.example.multimodule.service.ServiceProperties value1 = new com.example.multimodule.service.ServiceProperties();
            value1.setMessage("  padded  ");
            context.getBeanFactory().registerSingleton("fixture0", value1);
            context.register(com.example.multimodule.service.MyService.class);
            context.refresh();
            var subject = context.getBean(com.example.multimodule.service.MyService.class);
            assertEquals("  padded  ", subject.message());
        }
    }

    @Test
    void testPunctuationWelcome() throws Exception {
        try (var context = new org.springframework.context.annotation.AnnotationConfigApplicationContext()) {
            com.example.multimodule.service.ServiceProperties value1 = new com.example.multimodule.service.ServiceProperties();
            value1.setMessage("Test!");
            context.getBeanFactory().registerSingleton("fixture0", value1);
            context.register(com.example.multimodule.service.MyService.class);
            context.refresh();
            var subject = context.getBean(com.example.multimodule.service.MyService.class);
            assertEquals("Test!", subject.message());
        }
    }
}
