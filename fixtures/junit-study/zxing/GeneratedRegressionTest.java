import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.assertEquals;

public class GeneratedRegressionTest {
    @Test
    void testBarcode0637890() throws Exception {
        assertEquals("06300000789", com.google.zxing.oned.UPCEReader.convertUPCEtoUPCA("0637890"));
    }

    @Test
    void testBarcode1637891() throws Exception {
        assertEquals("16310000789", com.google.zxing.oned.UPCEReader.convertUPCEtoUPCA("1637891"));
    }

    @Test
    void testBarcode06378927() throws Exception {
        assertEquals("063200007897", com.google.zxing.oned.UPCEReader.convertUPCEtoUPCA("06378927"));
    }

    @Test
    void testBarcode1637893() throws Exception {
        assertEquals("16370000089", com.google.zxing.oned.UPCEReader.convertUPCEtoUPCA("1637893"));
    }

    @Test
    void testBarcode06378947() throws Exception {
        assertEquals("063780000097", com.google.zxing.oned.UPCEReader.convertUPCEtoUPCA("06378947"));
    }

    @Test
    void testBarcode16378995() throws Exception {
        assertEquals("163789000095", com.google.zxing.oned.UPCEReader.convertUPCEtoUPCA("16378995"));
    }
}
