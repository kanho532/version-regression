package org.apache.commons.csv;

import java.util.Iterator;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

public class AgentRegressionTest {

    @Test
    public void peekWithHasNextDoesNotConsumeRecordForFreshIterator() throws Exception {
        final CSVParser parser = CSVParser.parse("a,b\nc,d\n", CSVFormat.DEFAULT);

        final Iterator<CSVRecord> firstIterator = parser.iterator();
        assertTrue(firstIterator.hasNext(), "first iterator should see the first record");

        final Iterator<CSVRecord> secondIterator = parser.iterator();
        assertTrue(secondIterator.hasNext(), "fresh iterator should still see the first record");

        final CSVRecord record = secondIterator.next();
        assertEquals("a", record.get(0), "fresh iterator must not lose the peeked record");
        assertEquals("b", record.get(1));
    }
}
