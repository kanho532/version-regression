import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;

public class GeneratedRegressionTest {
    @Test
    void testLimitZero() throws Exception {
        org.apache.commons.collections4.trie.analyzer.StringKeyAnalyzer value1 = new org.apache.commons.collections4.trie.analyzer.StringKeyAnalyzer();
        assertEquals(false, value1.isBitSet("09", 0, 0));
    }

    @Test
    void testFirstBit() throws Exception {
        org.apache.commons.collections4.trie.analyzer.StringKeyAnalyzer value1 = new org.apache.commons.collections4.trie.analyzer.StringKeyAnalyzer();
        assertEquals(true, value1.isBitSet("Az", 0, 1));
    }

    @Test
    void testSpaceMid() throws Exception {
        org.apache.commons.collections4.trie.analyzer.StringKeyAnalyzer value1 = new org.apache.commons.collections4.trie.analyzer.StringKeyAnalyzer();
        assertEquals(false, value1.isBitSet("  ", 5, 6));
    }

    @Test
    void testQuestionPos8() throws Exception {
        org.apache.commons.collections4.trie.analyzer.StringKeyAnalyzer value1 = new org.apache.commons.collections4.trie.analyzer.StringKeyAnalyzer();
        assertEquals(false, value1.isBitSet("Q?", 8, 34));
    }

    @Test
    void testTildePos16() throws Exception {
        org.apache.commons.collections4.trie.analyzer.StringKeyAnalyzer value1 = new org.apache.commons.collections4.trie.analyzer.StringKeyAnalyzer();
        assertEquals(false, value1.isBitSet("~!", 16, 17));
    }

    @Test
    void testPuPos33() throws Exception {
        org.apache.commons.collections4.trie.analyzer.StringKeyAnalyzer value1 = new org.apache.commons.collections4.trie.analyzer.StringKeyAnalyzer();
        assertEquals(true, value1.isBitSet("pu", 33, 34));
    }

    @Test
    void branch1() throws Exception {
        org.apache.commons.collections4.trie.analyzer.StringKeyAnalyzer value1 = new org.apache.commons.collections4.trie.analyzer.StringKeyAnalyzer();
        assertEquals(false, value1.isBitSet("Az", 33, 0));
    }
}
