import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;

public class GeneratedRegressionTest {
    @Test
    void testBaselineWorld() throws Exception {
        try (var context = new org.springframework.context.annotation.AnnotationConfigApplicationContext()) {
            context.register(com.example.restservice.GreetingController.class);
            context.refresh();
            var subject = context.getBean(com.example.restservice.GreetingController.class);
            assertEquals("Hello, World!", subject.greeting("World").content());
        }
    }

    @Test
    void testSingleCharacter() throws Exception {
        try (var context = new org.springframework.context.annotation.AnnotationConfigApplicationContext()) {
            context.register(com.example.restservice.GreetingController.class);
            context.refresh();
            var subject = context.getBean(com.example.restservice.GreetingController.class);
            assertEquals("Hello, J!", subject.greeting("J").content());
        }
    }

    @Test
    void testSpaceName() throws Exception {
        try (var context = new org.springframework.context.annotation.AnnotationConfigApplicationContext()) {
            context.register(com.example.restservice.GreetingController.class);
            context.refresh();
            var subject = context.getBean(com.example.restservice.GreetingController.class);
            assertEquals("Hello, Ana Li!", subject.greeting("Ana Li").content());
        }
    }

    @Test
    void testHyphenName() throws Exception {
        try (var context = new org.springframework.context.annotation.AnnotationConfigApplicationContext()) {
            context.register(com.example.restservice.GreetingController.class);
            context.refresh();
            var subject = context.getBean(com.example.restservice.GreetingController.class);
            assertEquals("Hello, Jo-Anne!", subject.greeting("Jo-Anne").content());
        }
    }

    @Test
    void testAmpersandName() throws Exception {
        try (var context = new org.springframework.context.annotation.AnnotationConfigApplicationContext()) {
            context.register(com.example.restservice.GreetingController.class);
            context.refresh();
            var subject = context.getBean(com.example.restservice.GreetingController.class);
            assertEquals("Hello, A&B!", subject.greeting("A&B").content());
        }
    }

    @Test
    void testNumericStringName() throws Exception {
        try (var context = new org.springframework.context.annotation.AnnotationConfigApplicationContext()) {
            context.register(com.example.restservice.GreetingController.class);
            context.refresh();
            var subject = context.getBean(com.example.restservice.GreetingController.class);
            assertEquals("Hello, 8!", subject.greeting("8").content());
        }
    }
}
