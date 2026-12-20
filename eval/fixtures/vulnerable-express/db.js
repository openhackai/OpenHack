// Deliberately naive query helpers for the evaluation fixture.
exports.query = async (sql) => [{ sql }];
exports.queryRead = async (sql) => ({ sql });
