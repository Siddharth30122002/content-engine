import { config } from "../utils/config.js";
import { fetchWithTimeout } from "../utils/http.js";

interface GroqMessage {
  role: "system" | "user";
  content: string;
}

interface GroqResponse {
  choices?: Array<{
    message?: {
      content?: string;
    };
    finish_reason?: string;
  }>;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Groq's 429 body includes a "try again in Xs" hint — use it when present, otherwise back off exponentially. */
function retryDelayMs(body: string, attempt: number): number {
  const match = body.match(/try again in ([\d.]+)s/i);
  if (match) return Math.ceil(Number.parseFloat(match[1]) * 1000) + 500;
  return 2000 * 2 ** attempt;
}

export async function callGroq(messages: GroqMessage[], temperature = 0.3): Promise<string> {
  const maxAttempts = 4;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const response = await fetchWithTimeout(
      "https://api.groq.com/openai/v1/chat/completions",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${config.GROQ_API_KEY}`
        },
        body: JSON.stringify({
          model: config.GROQ_MODEL,
          messages,
          temperature,
          max_tokens: 8000,
          response_format: { type: "json_object" }
        })
      },
      60000
    );

    if (response.status === 429 && attempt < maxAttempts - 1) {
      const body = await response.text();
      await sleep(retryDelayMs(body, attempt));
      continue;
    }

    if (!response.ok) {
      const body = await response.text();
      throw new Error(`Groq request failed with ${response.status}: ${body.slice(0, 500)}`);
    }

    const data = (await response.json()) as GroqResponse;
    const choice = data.choices?.[0];
    const content = choice?.message?.content;
    if (!content) throw new Error("Groq returned an empty response.");
    if (choice?.finish_reason === "length") {
      throw new Error("Groq response was truncated (hit max_tokens) before completing the JSON.");
    }

    return content;
  }

  throw new Error("Groq request failed after repeated rate-limit retries.");
}
