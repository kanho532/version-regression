import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;

public class GeneratedRegressionTest {
    @Test
    void test1() throws Exception {
        try (var context = new org.springframework.context.annotation.AnnotationConfigApplicationContext()) {
            var mock0 = org.mockito.Mockito.mock(com.example.accessingdatamysql.UserRepository.class);
            context.registerBean("userRepository", com.example.accessingdatamysql.UserRepository.class, () -> mock0, d -> d.setPrimary(true));
            context.register(com.example.accessingdatamysql.MainController.class);
            context.refresh();
            var subject = context.getBean(com.example.accessingdatamysql.MainController.class);
            assertEquals("Saved", subject.addNewUser("Y", "a@example.org"));
        }
    }

    @Test
    void test2() throws Exception {
        try (var context = new org.springframework.context.annotation.AnnotationConfigApplicationContext()) {
            var mock0 = org.mockito.Mockito.mock(com.example.accessingdatamysql.UserRepository.class);
            context.registerBean("userRepository", com.example.accessingdatamysql.UserRepository.class, () -> mock0, d -> d.setPrimary(true));
            context.register(com.example.accessingdatamysql.MainController.class);
            context.refresh();
            var subject = context.getBean(com.example.accessingdatamysql.MainController.class);
            assertEquals("Saved", subject.addNewUser("Bo", "atlas.test@example.org"));
        }
    }

    @Test
    void test3() throws Exception {
        try (var context = new org.springframework.context.annotation.AnnotationConfigApplicationContext()) {
            var mock0 = org.mockito.Mockito.mock(com.example.accessingdatamysql.UserRepository.class);
            context.registerBean("userRepository", com.example.accessingdatamysql.UserRepository.class, () -> mock0, d -> d.setPrimary(true));
            context.register(com.example.accessingdatamysql.MainController.class);
            context.refresh();
            var subject = context.getBean(com.example.accessingdatamysql.MainController.class);
            assertEquals("Saved", subject.addNewUser("Quinn-Ann", "s+news@example.org"));
        }
    }

    @Test
    void test4() throws Exception {
        try (var context = new org.springframework.context.annotation.AnnotationConfigApplicationContext()) {
            var mock0 = org.mockito.Mockito.mock(com.example.accessingdatamysql.UserRepository.class);
            context.registerBean("userRepository", com.example.accessingdatamysql.UserRepository.class, () -> mock0, d -> d.setPrimary(true));
            context.register(com.example.accessingdatamysql.MainController.class);
            context.refresh();
            var subject = context.getBean(com.example.accessingdatamysql.MainController.class);
            assertEquals("Saved", subject.addNewUser("Evan Yang", "a@example.org"));
        }
    }

    @Test
    void test5() throws Exception {
        try (var context = new org.springframework.context.annotation.AnnotationConfigApplicationContext()) {
            var mock0 = org.mockito.Mockito.mock(com.example.accessingdatamysql.UserRepository.class);
            context.registerBean("userRepository", com.example.accessingdatamysql.UserRepository.class, () -> mock0, d -> d.setPrimary(true));
            context.register(com.example.accessingdatamysql.MainController.class);
            context.refresh();
            var subject = context.getBean(com.example.accessingdatamysql.MainController.class);
            assertEquals("Saved", subject.addNewUser("Alberta", "atlas.test@example.org"));
        }
    }

    @Test
    void test6() throws Exception {
        try (var context = new org.springframework.context.annotation.AnnotationConfigApplicationContext()) {
            var mock0 = org.mockito.Mockito.mock(com.example.accessingdatamysql.UserRepository.class);
            context.registerBean("userRepository", com.example.accessingdatamysql.UserRepository.class, () -> mock0, d -> d.setPrimary(true));
            context.register(com.example.accessingdatamysql.MainController.class);
            context.refresh();
            var subject = context.getBean(com.example.accessingdatamysql.MainController.class);
            assertEquals("Saved", subject.addNewUser("Charlotte", "s+news@example.org"));
        }
    }

    @Test
    void branch1() throws Exception {
        try (var context = new org.springframework.context.annotation.AnnotationConfigApplicationContext()) {
            var mock0 = org.mockito.Mockito.mock(com.example.accessingdatamysql.UserRepository.class);
            context.registerBean("userRepository", com.example.accessingdatamysql.UserRepository.class, () -> mock0, d -> d.setPrimary(true));
            context.register(com.example.accessingdatamysql.MainController.class);
            context.refresh();
            var subject = context.getBean(com.example.accessingdatamysql.MainController.class);
            assertEquals("Saved", subject.addNewUser("Leighton", "a@example.org"));
        }
    }
}
