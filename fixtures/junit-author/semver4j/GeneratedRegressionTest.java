import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;

public class GeneratedRegressionTest {
    @Test
    void testCompareLess() throws Exception {
        assertEquals(-1, new com.vdurmont.semver4j.Semver("1.0.0").compareTo(new com.vdurmont.semver4j.Semver("2.0.0")));
    }

    @Test
    void testCompareGreater() throws Exception {
        assertEquals(1, new com.vdurmont.semver4j.Semver("3.0.0").compareTo(new com.vdurmont.semver4j.Semver("1.0.0")));
    }

    @Test
    void testCompareEqual() throws Exception {
        assertEquals(0, new com.vdurmont.semver4j.Semver("2.0.0").compareTo(new com.vdurmont.semver4j.Semver("2.0.0")));
    }
}
