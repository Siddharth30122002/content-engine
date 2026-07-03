const format = (level, message, context) => JSON.stringify({
    level,
    message,
    time: new Date().toISOString(),
    ...(context ? { context } : {})
});
export const logger = {
    info: (message, context) => console.log(format("info", message, context)),
    warn: (message, context) => console.warn(format("warn", message, context)),
    error: (message, context) => console.error(format("error", message, context))
};
