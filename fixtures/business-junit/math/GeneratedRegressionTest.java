import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;

public class GeneratedRegressionTest {
    @Test
    void testCorner0() throws Exception {
        org.apache.commons.math3.fraction.Fraction value1 = new org.apache.commons.math3.fraction.Fraction(-12, 1);
        org.apache.commons.math3.fraction.Fraction value2 = new org.apache.commons.math3.fraction.Fraction(-12, 1);
        assertEquals(0, value1.compareTo(value2));
    }

    @Test
    void testCorner1() throws Exception {
        org.apache.commons.math3.fraction.Fraction value1 = new org.apache.commons.math3.fraction.Fraction(-12, 1);
        org.apache.commons.math3.fraction.Fraction value2 = new org.apache.commons.math3.fraction.Fraction(-12, 12);
        assertEquals(-1, value1.compareTo(value2));
    }

    @Test
    void testCorner2() throws Exception {
        org.apache.commons.math3.fraction.Fraction value1 = new org.apache.commons.math3.fraction.Fraction(-12, 1);
        org.apache.commons.math3.fraction.Fraction value2 = new org.apache.commons.math3.fraction.Fraction(12, 1);
        assertEquals(-1, value1.compareTo(value2));
    }

    @Test
    void testCorner3() throws Exception {
        org.apache.commons.math3.fraction.Fraction value1 = new org.apache.commons.math3.fraction.Fraction(-12, 1);
        org.apache.commons.math3.fraction.Fraction value2 = new org.apache.commons.math3.fraction.Fraction(12, 12);
        assertEquals(-1, value1.compareTo(value2));
    }

    @Test
    void testCorner4() throws Exception {
        org.apache.commons.math3.fraction.Fraction value1 = new org.apache.commons.math3.fraction.Fraction(-12, 12);
        org.apache.commons.math3.fraction.Fraction value2 = new org.apache.commons.math3.fraction.Fraction(-12, 1);
        assertEquals(1, value1.compareTo(value2));
    }

    @Test
    void testCorner5() throws Exception {
        org.apache.commons.math3.fraction.Fraction value1 = new org.apache.commons.math3.fraction.Fraction(-12, 12);
        org.apache.commons.math3.fraction.Fraction value2 = new org.apache.commons.math3.fraction.Fraction(-12, 12);
        assertEquals(0, value1.compareTo(value2));
    }
}
