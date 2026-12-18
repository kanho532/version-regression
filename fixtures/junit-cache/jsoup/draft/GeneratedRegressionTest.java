import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;

public class GeneratedRegressionTest {
    @Test
    void test1() throws Exception {
        assertEquals(true, org.jsoup.internal.StringUtil.isBlank(""));
    }

    @Test
    void test2() throws Exception {
        assertEquals(true, org.jsoup.internal.StringUtil.isBlank(" "));
    }

    @Test
    void test3() throws Exception {
        assertEquals(true, org.jsoup.internal.StringUtil.isBlank("     "));
    }

    @Test
    void test4() throws Exception {
        assertEquals(false, org.jsoup.internal.StringUtil.isBlank("a"));
    }

    @Test
    void test5() throws Exception {
        assertEquals(false, org.jsoup.internal.StringUtil.isBlank(" A"));
    }

    @Test
    void test6() throws Exception {
        assertEquals(false, org.jsoup.internal.StringUtil.isBlank("A "));
    }
}
