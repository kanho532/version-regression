import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;

public class GeneratedRegressionTest {
    @Test
    void testNegativeBoundary() throws Exception {
        assertEquals(false, com.thealgorithms.maths.Prime.PrimeCheck.isPrime(-50));
    }

    @Test
    void testZero() throws Exception {
        assertEquals(false, com.thealgorithms.maths.Prime.PrimeCheck.isPrime(0));
    }

    @Test
    void testOne() throws Exception {
        assertEquals(false, com.thealgorithms.maths.Prime.PrimeCheck.isPrime(1));
    }

    @Test
    void testSmallestPrime() throws Exception {
        assertEquals(true, com.thealgorithms.maths.Prime.PrimeCheck.isPrime(2));
    }

    @Test
    void testLargePrime() throws Exception {
        assertEquals(true, com.thealgorithms.maths.Prime.PrimeCheck.isPrime(149));
    }

    @Test
    void testMaxComposite() throws Exception {
        assertEquals(false, com.thealgorithms.maths.Prime.PrimeCheck.isPrime(150));
    }
}
