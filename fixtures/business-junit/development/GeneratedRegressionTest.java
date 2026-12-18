import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;

public class GeneratedRegressionTest {
    @Test
    void testZeroHoursNormal() throws Exception {
        try (var context = new org.springframework.context.annotation.AnnotationConfigApplicationContext()) {
            context.register(repairs.Labor.class);
            context.register(repairs.Workshop.class);
            context.refresh();
            var subject = context.getBean(repairs.Workshop.class);
            repairs.Ticket value1 = new repairs.Ticket();
            repairs.Details value2 = new repairs.Details(0, false);
            value1.setJob(value2);
            assertEquals(0, subject.invoice(value1).price());
        }
    }

    @Test
    void testZeroHoursUrgent() throws Exception {
        try (var context = new org.springframework.context.annotation.AnnotationConfigApplicationContext()) {
            context.register(repairs.Labor.class);
            context.register(repairs.Workshop.class);
            context.refresh();
            var subject = context.getBean(repairs.Workshop.class);
            repairs.Ticket value1 = new repairs.Ticket();
            repairs.Details value2 = new repairs.Details(0, true);
            value1.setJob(value2);
            assertEquals(0, subject.invoice(value1).price());
        }
    }

    @Test
    void testMaxHoursNormal() throws Exception {
        try (var context = new org.springframework.context.annotation.AnnotationConfigApplicationContext()) {
            context.register(repairs.Labor.class);
            context.register(repairs.Workshop.class);
            context.refresh();
            var subject = context.getBean(repairs.Workshop.class);
            repairs.Ticket value1 = new repairs.Ticket();
            repairs.Details value2 = new repairs.Details(48, false);
            value1.setJob(value2);
            assertEquals(672, subject.invoice(value1).price());
        }
    }

    @Test
    void testOneHourUrgent() throws Exception {
        try (var context = new org.springframework.context.annotation.AnnotationConfigApplicationContext()) {
            context.register(repairs.Labor.class);
            context.register(repairs.Workshop.class);
            context.refresh();
            var subject = context.getBean(repairs.Workshop.class);
            repairs.Ticket value1 = new repairs.Ticket();
            repairs.Details value2 = new repairs.Details(1, true);
            value1.setJob(value2);
            assertEquals(25, subject.invoice(value1).price());
        }
    }

    @Test
    void branch1() throws Exception {
        try (var context = new org.springframework.context.annotation.AnnotationConfigApplicationContext()) {
            context.register(repairs.Labor.class);
            context.register(repairs.Workshop.class);
            context.refresh();
            var subject = context.getBean(repairs.Workshop.class);
            repairs.Ticket value1 = new repairs.Ticket();
            repairs.Details value2 = new repairs.Details(23, true);
            value1.setJob(value2);
            assertEquals(352, subject.invoice(value1).price());
        }
    }

    @Test
    void branch2() throws Exception {
        try (var context = new org.springframework.context.annotation.AnnotationConfigApplicationContext()) {
            context.register(repairs.Labor.class);
            context.register(repairs.Workshop.class);
            context.refresh();
            var subject = context.getBean(repairs.Workshop.class);
            repairs.Ticket value1 = new repairs.Ticket();
            repairs.Details value2 = new repairs.Details(25, true);
            value1.setJob(value2);
            assertEquals(380, subject.invoice(value1).price());
        }
    }

    @Test
    void branch3() throws Exception {
        try (var context = new org.springframework.context.annotation.AnnotationConfigApplicationContext()) {
            context.register(repairs.Labor.class);
            context.register(repairs.Workshop.class);
            context.refresh();
            var subject = context.getBean(repairs.Workshop.class);
            repairs.Ticket value1 = new repairs.Ticket();
            repairs.Details value2 = new repairs.Details(22, true);
            value1.setJob(value2);
            assertEquals(319, subject.invoice(value1).price());
        }
    }

    @Test
    void branch4() throws Exception {
        try (var context = new org.springframework.context.annotation.AnnotationConfigApplicationContext()) {
            context.register(repairs.Labor.class);
            context.register(repairs.Workshop.class);
            context.refresh();
            var subject = context.getBean(repairs.Workshop.class);
            repairs.Ticket value1 = new repairs.Ticket();
            repairs.Details value2 = new repairs.Details(24, true);
            value1.setJob(value2);
            assertEquals(366, subject.invoice(value1).price());
        }
    }
}
