import java.io.Reader;
import java.util.Arrays;
import org.apache.commons.lang3.ClassUtils;
import org.apache.commons.lang3.StringUtils;
import org.apache.commons.lang3.Validate;
import org.apache.commons.lang3.math.NumberUtils;
import org.apache.commons.lang3.text.StrBuilder;

@SuppressWarnings("deprecation")
public final class LangChecks {
    private static void record(String id, String expected, Object actual) {
        System.out.println(id + "\t" + expected + "\t" + actual);
    }

    public static void main(String[] args) throws Exception {
        String index = "no exception";
        try {
            Validate.noNullElements(Arrays.asList("one", "two", null));
        } catch (IllegalArgumentException error) {
            index = error.getMessage();
        }
        record("index", "The validated collection contains null element at index: 2", index);
        try (Reader reader = new StrBuilder("abcdef").asReader()) {
            reader.read();
            record("skip", "5", reader.skip(Long.MAX_VALUE));
        } catch (ArithmeticException error) {
            record("skip", "5", error.getClass().getSimpleName());
        }
        try {
            record("primitive", "int", ClassUtils.getClass(" int ").getName());
        } catch (ClassNotFoundException error) {
            record("primitive", "int", "ClassNotFoundException");
        }
        record("plain", "int", ClassUtils.getClass("int").getName());
        record("trim", "abc", StringUtils.trim(" abc "));
        record("number", "42", NumberUtils.toInt("42"));
    }
}
