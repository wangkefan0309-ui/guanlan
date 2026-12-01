export const legacyTopics = ['ai-learning', 'ai-news', 'finance', 'law', 'headlines', 'leisure'] as const;
export const topics = [...legacyTopics, 'cognition', 'opinion'] as const;
export type Topic = typeof topics[number];
export const topicLabels: Record<Topic, string> = {
  'ai-learning': 'AI 应用与基础', 'ai-news': 'AI 资讯', finance: '财经金融', law: '法律', headlines: '热点速览',
  leisure: '娱乐与生活', cognition: '认知', opinion: '观点',
};
