type LogContext = Record<string, unknown>;

const format = (level: string, message: string, context?: LogContext) =>
  JSON.stringify({
    level,
    message,
    time: new Date().toISOString(),
    ...(context ? { context } : {})
  });

export const logger = {
  info: (message: string, context?: LogContext) => console.log(format("info", message, context)),
  warn: (message: string, context?: LogContext) => console.warn(format("warn", message, context)),
  error: (message: string, context?: LogContext) => console.error(format("error", message, context))
};
