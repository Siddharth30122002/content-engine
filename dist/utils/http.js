export async function fetchWithTimeout(url, init = {}, timeoutMs = 15000) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(url, {
            ...init,
            signal: controller.signal,
            headers: {
                "accept": "application/json,text/xml,application/xml,text/html;q=0.9,*/*;q=0.8",
                ...(init.headers ?? {})
            }
        });
    }
    finally {
        clearTimeout(timeout);
    }
}
