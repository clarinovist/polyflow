import OpenAI from 'openai';

const LLM_TIMEOUT_MS = 60_000;

/** OpenAI-compatible client for supervised auto-learn (drafts, recipes). */
export function getLearningLlmClient(): OpenAI {
    return new OpenAI({
        apiKey: process.env.LLM_API_KEY || '',
        baseURL: process.env.LLM_BASE_URL || 'http://localhost:11434/v1',
        timeout: LLM_TIMEOUT_MS,
        maxRetries: 1,
    });
}

export function learningLlmModel(): string {
    return process.env.LLM_MODEL || 'deepseek-r1:7b';
}

/** First {...} block of a model reply, or null. Throws on malformed JSON. */
export function extractJsonObject(content: string): unknown {
    const start = content.indexOf('{');
    const end = content.lastIndexOf('}');
    if (start < 0 || end <= start) return null;
    return JSON.parse(content.slice(start, end + 1));
}
