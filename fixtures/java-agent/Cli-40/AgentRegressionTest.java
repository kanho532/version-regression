package org.apache.commons.cli;

import static org.junit.jupiter.api.Assertions.assertThrows;

import org.junit.jupiter.api.Test;

public class AgentRegressionTest {

    @Test
    public void createValueWithUnsupportedClassShouldThrowParseException() {
        assertThrows(ParseException.class, () -> TypeHandler.createValue("42", Integer.class));
    }
}
