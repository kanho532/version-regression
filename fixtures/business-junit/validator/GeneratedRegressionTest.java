import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;

public class GeneratedRegressionTest {
    @Test
    void testLowerBoundInclusive() throws Exception {
        org.apache.commons.validator.routines.IntegerValidator value1 = new org.apache.commons.validator.routines.IntegerValidator();
        assertEquals(true, value1.isInRange(1, 1, 60));
    }

    @Test
    void testUpperBoundInclusive() throws Exception {
        org.apache.commons.validator.routines.IntegerValidator value1 = new org.apache.commons.validator.routines.IntegerValidator();
        assertEquals(true, value1.isInRange(119, 40, 119));
    }

    @Test
    void testBelowLowerBound() throws Exception {
        org.apache.commons.validator.routines.IntegerValidator value1 = new org.apache.commons.validator.routines.IntegerValidator();
        assertEquals(false, value1.isInRange(0, 1, 60));
    }

    @Test
    void testAboveUpperBound() throws Exception {
        org.apache.commons.validator.routines.IntegerValidator value1 = new org.apache.commons.validator.routines.IntegerValidator();
        assertEquals(false, value1.isInRange(61, 40, 60));
    }

    @Test
    void testInsideRange() throws Exception {
        org.apache.commons.validator.routines.IntegerValidator value1 = new org.apache.commons.validator.routines.IntegerValidator();
        assertEquals(true, value1.isInRange(35, 10, 80));
    }

    @Test
    void testNearUpperInside() throws Exception {
        org.apache.commons.validator.routines.IntegerValidator value1 = new org.apache.commons.validator.routines.IntegerValidator();
        assertEquals(true, value1.isInRange(59, 40, 60));
    }
}
