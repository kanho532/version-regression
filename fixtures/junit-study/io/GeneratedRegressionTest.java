import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;

public class GeneratedRegressionTest {
    @Test
    void testEmptyPath() throws Exception {
        assertEquals(0, org.apache.commons.io.FilenameUtils.getPrefixLength(""));
    }

    @Test
    void testRootSlash() throws Exception {
        assertEquals(1, org.apache.commons.io.FilenameUtils.getPrefixLength("/"));
    }

    @Test
    void testTildeHome() throws Exception {
        assertEquals(2, org.apache.commons.io.FilenameUtils.getPrefixLength("~"));
    }

    @Test
    void testUserHomeSubpath() throws Exception {
        assertEquals(5, org.apache.commons.io.FilenameUtils.getPrefixLength("~fox/log"));
    }

    @Test
    void testDrivePrefix() throws Exception {
        assertEquals(3, org.apache.commons.io.FilenameUtils.getPrefixLength("E:/log"));
    }

    @Test
    void testNetworkPrefix() throws Exception {
        assertEquals(7, org.apache.commons.io.FilenameUtils.getPrefixLength("//team/log"));
    }
}
