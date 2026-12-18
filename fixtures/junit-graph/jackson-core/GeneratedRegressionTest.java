import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;

public class GeneratedRegressionTest {
    @Test
    void testCharToHexDigitZero() throws Exception {
        assertEquals(0, tools.jackson.core.io.CharTypes.charToHex(48));
    }

    @Test
    void testCharToHexAtSignBoundary() throws Exception {
        assertEquals(-1, tools.jackson.core.io.CharTypes.charToHex(64));
    }

    @Test
    void testCharToHexUpperA() throws Exception {
        assertEquals(10, tools.jackson.core.io.CharTypes.charToHex(65));
    }

    @Test
    void testCharToHexUpperF() throws Exception {
        assertEquals(15, tools.jackson.core.io.CharTypes.charToHex(70));
    }

    @Test
    void testCharToHexLowerA() throws Exception {
        assertEquals(10, tools.jackson.core.io.CharTypes.charToHex(97));
    }

    @Test
    void testCharToHexLowerF() throws Exception {
        assertEquals(15, tools.jackson.core.io.CharTypes.charToHex(102));
    }
}
