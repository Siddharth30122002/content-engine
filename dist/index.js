import cron from "node-cron";
import { runEngine } from "./engine.js";
import { startDashboard } from "./server/dashboard.js";
import { config } from "./utils/config.js";
import { logger } from "./utils/logger.js";
const args = new Set(process.argv.slice(2));
async function main() {
    if (args.has("--once")) {
        await runEngine();
        return;
    }
    if (!cron.validate(config.SCHEDULE_CRON)) {
        throw new Error(`Invalid SCHEDULE_CRON: ${config.SCHEDULE_CRON}`);
    }
    const server = startDashboard({ scheduleEnabled: args.has("--schedule") });
    const shutdown = (signal) => {
        logger.info("Shutting down", { signal });
        server.close(() => process.exit(0));
        // Force-exit if connections (e.g. open SSE streams) keep the server alive.
        setTimeout(() => process.exit(0), 5000).unref();
    };
    process.on("SIGINT", () => shutdown("SIGINT"));
    process.on("SIGTERM", () => shutdown("SIGTERM"));
}
main().catch((error) => {
    logger.error("Application failed", { error: String(error) });
    process.exitCode = 1;
});
