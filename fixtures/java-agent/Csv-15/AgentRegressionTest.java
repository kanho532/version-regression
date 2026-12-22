package org.apache.commons.csv;

import static org.junit.jupiter.api.Assertions.assertEquals;

import org.junit.jupiter.api.Test;

class AgentRegressionTest {

    @Test
    void excelDoesNotQuoteFirstJapaneseField() throws Exception {
        String formatted = CSVFormat.EXCEL.format("あ", "い", "う");
        assertEquals("あ,い,う\r\n", formatted);
    }
}
