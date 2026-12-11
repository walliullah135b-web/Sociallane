// Test defaults. Integration tests need a real Postgres (TEST_DATABASE_URL).
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@localhost:5432/sociallane_test";
process.env.APP_URL ??= "http://localhost:3000";
process.env.TOKEN_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString("base64");
process.env.SESSION_SECRET ??= "test-session-secret-at-least-32-characters-long";
process.env.STORAGE_DRIVER ??= "local";
process.env.LOCAL_STORAGE_DIR ??= "/tmp/sociallane-test-storage";
