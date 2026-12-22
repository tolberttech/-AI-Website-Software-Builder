import { createApp } from "./app.js";
import { migrate, pool } from "./db.js";

await migrate();
const port = Number(process.env.PORT ?? 3000);
const server = createApp().listen(port, process.env.HOST ?? "0.0.0.0", () => console.log(`Listening on port ${port}`));
process.on("SIGTERM", () => server.close(() => pool.end().then(() => process.exit(0))));
