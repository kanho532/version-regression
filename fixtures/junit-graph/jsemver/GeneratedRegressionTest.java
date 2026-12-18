import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;

public class GeneratedRegressionTest {
    @Test
    void testStrictFullVersion() throws Exception {
        assertEquals(true, com.github.zafarkhaja.semver.Version.isValid("1.2.3", true));
    }

    @Test
    void testStrictPartialMinor() throws Exception {
        assertEquals(false, com.github.zafarkhaja.semver.Version.isValid("1.2", true));
    }

    @Test
    void testLenientPartialMinor() throws Exception {
        assertEquals(true, com.github.zafarkhaja.semver.Version.isValid("1.2", false));
    }

    @Test
    void testStrictPrerelease() throws Exception {
        assertEquals(true, com.github.zafarkhaja.semver.Version.isValid("1.2.3-beta", true));
    }

    @Test
    void testStrictLeadingV() throws Exception {
        assertEquals(false, com.github.zafarkhaja.semver.Version.isValid("v2.0.0", true));
    }

    @Test
    void testStrictMalformedDoubleDot() throws Exception {
        assertEquals(false, com.github.zafarkhaja.semver.Version.isValid("1..2", true));
    }
}
