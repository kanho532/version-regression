import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;

public class GeneratedRegressionTest {
    @Test
    void testEmptyString() throws Exception {
        assertEquals(true, org.apache.commons.codec.binary.Base64.isBase64(""));
    }

    @Test
    void testSingleDigit() throws Exception {
        assertEquals(true, org.apache.commons.codec.binary.Base64.isBase64("7"));
    }

    @Test
    void testStandardPadding() throws Exception {
        assertEquals(true, org.apache.commons.codec.binary.Base64.isBase64("Zg=="));
    }

    @Test
    void testStandardSpecialChars() throws Exception {
        assertEquals(true, org.apache.commons.codec.binary.Base64.isBase64("+/"));
    }

    @Test
    void testUrlSafeChars() throws Exception {
        assertEquals(true, org.apache.commons.codec.binary.Base64.isBase64("-_="));
    }

    @Test
    void testEmbeddedSpace() throws Exception {
        assertEquals(true, org.apache.commons.codec.binary.Base64.isBase64("A Z"));
    }
}
