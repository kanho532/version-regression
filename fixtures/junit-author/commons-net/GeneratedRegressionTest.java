import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;

public class GeneratedRegressionTest {
    @Test
    void testOne() throws Exception {
        var arg = new org.apache.commons.net.ftp.FTPFile();
        arg.setType(0);
        arg.setUser("albatros");
        arg.setGroup("checkers");
        arg.setSize(1L);
        arg.setName("a.txt");
        assertEquals("----------    0 albatros checkers        1 a.txt", arg.toFormattedString());
    }

    @Test
    void testTwo() throws Exception {
        var arg = new org.apache.commons.net.ftp.FTPFile();
        arg.setType(0);
        arg.setUser("dolphins");
        arg.setGroup("botanist");
        arg.setSize(9L);
        arg.setName("list.md");
        assertEquals("----------    0 dolphins botanist        9 list.md", arg.toFormattedString());
    }
}
