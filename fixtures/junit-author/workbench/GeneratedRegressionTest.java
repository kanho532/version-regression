import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;

public class GeneratedRegressionTest {
    @Test
    void testOne() throws Exception {
        try (var context = new org.springframework.context.annotation.AnnotationConfigApplicationContext()) {
            var mock0 = org.mockito.Mockito.mock(parcels.Capacity.class);
            context.registerBean("mock0", parcels.Capacity.class, () -> mock0, d -> d.setPrimary(true));
            context.register(parcels.Dispatch.class);
            context.refresh();
            var subject = context.getBean(parcels.Dispatch.class);
            var count = parcels.Count.of(5);
            var batch = new parcels.Batch(count);
            org.mockito.Mockito.when(mock0.free(5)).thenReturn(5);
            assertEquals(true, subject.accept(batch).accepted());
        }
    }

    @Test
    void test4() throws Exception {
        try (var context = new org.springframework.context.annotation.AnnotationConfigApplicationContext()) {
            var mock0 = org.mockito.Mockito.mock(parcels.Capacity.class);
            context.registerBean("mock0", parcels.Capacity.class, () -> mock0, d -> d.setPrimary(true));
            context.register(parcels.Dispatch.class);
            context.refresh();
            var subject = context.getBean(parcels.Dispatch.class);
            org.mockito.Mockito.when(mock0.free(4)).thenReturn(4);
            var count = parcels.Count.of(4);
            var batch = new parcels.Batch(count);
            assertEquals(false, subject.accept(batch).accepted());
        }
    }

    @Test
    void test6() throws Exception {
        try (var context = new org.springframework.context.annotation.AnnotationConfigApplicationContext()) {
            var mock0 = org.mockito.Mockito.mock(parcels.Capacity.class);
            context.registerBean("mock0", parcels.Capacity.class, () -> mock0, d -> d.setPrimary(true));
            context.register(parcels.Dispatch.class);
            context.refresh();
            var subject = context.getBean(parcels.Dispatch.class);
            org.mockito.Mockito.when(mock0.free(6)).thenReturn(6);
            var count = parcels.Count.of(6);
            var batch = new parcels.Batch(count);
            assertEquals(true, subject.accept(batch).accepted());
        }
    }
}
