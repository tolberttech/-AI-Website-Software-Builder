export const WEB = 3210, GATEWAY = 4210, MOCK = 4310;
export const DB = process.env.TEST_DATABASE_URL ?? "postgresql://aib:aib@localhost:5432/aib_test";
if (!/test/.test(new URL(DB).pathname)) throw new Error("TEST_DATABASE_URL must name a test database: its contents are deleted");
