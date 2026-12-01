import { z } from 'zod';
import { topics } from './material-topics';
import type { Material } from './model';

const keywords = z.string().trim().max(600);
export const articleFilterSchema = z.object({
  include: keywords.default(''),
  exclude: keywords.default(''),
}).strict();
export type ArticleFilter = z.infer<typeof articleFilterSchema>;

function terms(value: string | undefined) {
  return (value ?? '').normalize('NFKC').toLowerCase().split(/[\n,，、]+/).map(term => term.trim()).filter(Boolean);
}

export function articleMatches(filter?: ArticleFilter) {
  const needed = terms(filter?.include), excluded = terms(filter?.exclude);
  return ({ title, body }: Pick<Material, 'title' | 'body'>) => {
    if (!needed.length && !excluded.length) return true;
    const text = (title + '\n' + body).normalize('NFKC').toLowerCase();
    return (needed.length === 0 || needed.some(term => text.includes(term))) && !excluded.some(term => text.includes(term));
  };
}

const selectedTopics = z.array(z.enum(topics)).max(topics.length).refine(values => new Set(values).size === values.length).default([]);
export const historyPreferencesSchema = articleFilterSchema.extend({
  topics: selectedTopics,
  lookback: z.number().int().min(0).max(3650).default(0),
  order: z.enum(['balanced', 'oldest', 'recent']).default('balanced'),
  includeLater: z.boolean().default(true),
}).strict();
export type HistoryPreferences = z.infer<typeof historyPreferencesSchema>;
export const updatesPreferencesSchema = articleFilterSchema.extend({
  topics: selectedTopics,
  order: z.enum(['sources', 'newest']).default('sources'),
  preview: z.number().int().min(1).max(20).default(1),
}).strict();
export type UpdatesPreferences = z.infer<typeof updatesPreferencesSchema>;
export const defaultHistoryPreferences = historyPreferencesSchema.parse({});
export const defaultUpdatesPreferences = updatesPreferencesSchema.parse({});
export const maxHistoryItems = 12;
