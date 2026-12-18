import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;

public class GeneratedRegressionTest {
    @Test
    void testLowerBoundary4() throws Exception {
        try (var context = new org.springframework.context.annotation.AnnotationConfigApplicationContext()) {
            var mock0 = org.mockito.Mockito.mock(parcels.Capacity.class);
            org.mockito.Mockito.when(mock0.free(4)).thenReturn(4);
            context.registerBean("mock0", parcels.Capacity.class, () -> mock0, d -> d.setPrimary(true));
            context.register(parcels.Dispatch.class);
            context.refresh();
            var subject = context.getBean(parcels.Dispatch.class);
            parcels.Count value2 = parcels.Count.of(4);
            parcels.Batch value1 = new parcels.Batch(value2);
            assertEquals(false, subject.accept(value1).accepted());
        }
    }

    @Test
    void testInternalValue5() throws Exception {
        try (var context = new org.springframework.context.annotation.AnnotationConfigApplicationContext()) {
            var mock0 = org.mockito.Mockito.mock(parcels.Capacity.class);
            org.mockito.Mockito.when(mock0.free(5)).thenReturn(5);
            context.registerBean("mock0", parcels.Capacity.class, () -> mock0, d -> d.setPrimary(true));
            context.register(parcels.Dispatch.class);
            context.refresh();
            var subject = context.getBean(parcels.Dispatch.class);
            parcels.Count value2 = parcels.Count.of(5);
            parcels.Batch value1 = new parcels.Batch(value2);
            assertEquals(true, subject.accept(value1).accepted());
        }
    }

    @Test
    void testUpperBoundary6() throws Exception {
        try (var context = new org.springframework.context.annotation.AnnotationConfigApplicationContext()) {
            var mock0 = org.mockito.Mockito.mock(parcels.Capacity.class);
            org.mockito.Mockito.when(mock0.free(6)).thenReturn(6);
            context.registerBean("mock0", parcels.Capacity.class, () -> mock0, d -> d.setPrimary(true));
            context.register(parcels.Dispatch.class);
            context.refresh();
            var subject = context.getBean(parcels.Dispatch.class);
            parcels.Count value2 = parcels.Count.of(6);
            parcels.Batch value1 = new parcels.Batch(value2);
            assertEquals(true, subject.accept(value1).accepted());
        }
    }
}
