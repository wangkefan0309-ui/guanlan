export function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

export function asList(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function field(value: unknown, ...keys: string[]): unknown {
  for (const key of keys) value = asRecord(value)?.[key];
  return value;
}

export function asText(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

export function redactSecret(value: string, secret: string): string {
  return secret ? value.replaceAll(secret, '[redacted]') : value;
}

/** Parse a model reply without surfacing the provider's raw text in an error. */
export function parseModelJson(answer: string, invalidMessage: string): unknown {
  const text = answer.trim();
  const fenced = /^(\x60{3,}|~{3,})(?:json)?[ \t]*\r?\n([\s\S]+?)\r?\n\1[ \t]*$/i.exec(text);
  try {
    return JSON.parse(fenced?.[2] ?? text);
  } catch {
    throw new Error(invalidMessage);
  }
}

/** A bounded worker pool that preserves the input order. */
export async function mapWithConcurrency<Input, Output>(
  items: readonly Input[], limit: number, map: (value: Input) => Promise<Output>,
): Promise<Output[]> {
  const results = new Array<Output>(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next++;
      results[index] = await map(items[index]!);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
