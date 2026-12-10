import { defaultXProfile, parseXProfile, profileQuery } from './x-profile';
import { z } from 'zod';
import { readingRoot, webUrl } from './model';
import { dailyOptionsSchema, defaultLearningGoals } from './daily-model';
import { explorationProviders } from './exploration';
import { dailyDiscoveryTopics, defaultDiscoveryTarget, discoveryTopicsSchema, legacyDiscoveryTopics, maxDiscoveryTarget, minDiscoveryTarget, type DiscoveryTopic } from './discovery-topics';
import { defaultHistoryPreferences, defaultUpdatesPreferences, historyPreferencesSchema, maxHistoryItems, updatesPreferencesSchema } from './reading-preferences';
import { githubTokenPattern } from './direct-fetch';
import { parseDiscoveryFeedsSetting } from './discovery-v2';
import { MODEL_PRESETS, type ModelPresetId } from './model-presets';
import type { LlmProtocol } from './phase35-contract';
import { vaultNotePath } from './vault-notes';

const llmProtocolSchema = z.enum(['openai-chat', 'anthropic-messages', 'gemini-content']);
const modelPresetSchema = z.enum(['', ...MODEL_PRESETS.map(preset => preset.id)] as const);

const directSourceSettingSchema = z.object({
  id: z.string().min(1).max(120),
  name: z.string().trim().min(1).max(160),
  url: webUrl,
  kind: z.enum(['rss', 'youtube', 'podcast', 'reddit', 'wechat-rss']).default('rss'),
  category: z.string().trim().min(1).max(60).default('General'),
  topic: z.enum(['ai-learning', 'ai-news', 'finance', 'law', 'headlines', 'leisure', 'cognition', 'opinion']).default('ai-news'),
  enabled: z.boolean().default(true),
  autoFetchFullText: z.boolean().optional(),
  etag: z.string().max(512).optional(),
  lastModified: z.string().max(256).optional(),
  lastAttemptAt: z.string().max(80).optional(),
  lastSuccessAt: z.string().max(80).optional(),
  lastErrorCode: z.string().max(40).optional(),
  lastErrorMessage: z.string().max(500).optional(),
  lastImportedCount: z.number().int().nonnegative().optional(),
});
export type DirectSourceSetting = z.infer<typeof directSourceSettingSchema>;

const baseSettingsDefaults = { directory: 'Guanlan', serviceUrl: 'http://127.0.0.1:27183', serviceToken: '', guideUrl: 'https://api.deepseek.com', guideModel: 'deepseek-chat', guideKey: '', dailyBudget: 50, dailyMaxItems: 3, learningGoals: defaultLearningGoals, dailyAiLimit: 1, autoDailyAi: false, autoSync: true, syncIntervalMinutes: 5, autoExplore: false, searchProvider: 'deepseek-web' as typeof explorationProviders[number], searchKey: '', searchQueries: 'AI应用 开源技术 商业案例\n认知与学习 年轻人 职业成长', explorationGoals: '找近期有具体例子、做法或证据的好文章、帖子、播客和视频。关注AI怎么用、怎么学习和思考、年轻人的成长经验、技术与商业案例。行业消息少量精选。', discoveryTopics: [...dailyDiscoveryTopics] as DiscoveryTopic[], explorationMaxItems: defaultDiscoveryTarget, xEnabled: false, xProvider: 'free' as 'free' | 'socialdata', socialDataKey: '' };
export const settingsDefaults={...baseSettingsDefaults,historyMaxItems:2,historyPreferences:defaultHistoryPreferences,updatesPreferences:defaultUpdatesPreferences,
  projectAuto:false,projectInterests:'',initializedDirectories:[] as string[],initializedArchives:[] as string[],directoryApproved:false,archiveDirectory:'',
  wikiLocation:'',knownWikiLocations:[] as string[],knownArchiveDirectories:[] as string[],relocatedArchives:{} as Record<string,string>,
  recommendationMode:'mixed' as 'mixed'|'x', xProfile:defaultXProfile, xFill:true, interfaceLanguage:'system' as 'system'|'en'|'zh',
  onboardingCompleted:false, companionEnabled:false, usePluginPool:true, directSources:[] as DirectSourceSetting[],
  readingsDirectory: 'Guanlan/Readings', wikiDirectory: 'Guanlan/Wiki', initializedNoteDirectories: [] as string[], githubToken: '', discoveryTopN: 5, discoveryInterests: '', discoveryFeeds: '', discoveryWebSearch: false,
  guideProtocol: 'openai-chat' as LlmProtocol, guidePreset: '' as ModelPresetId | '',
};
export type Settings = typeof settingsDefaults;

/** The optional GitHub credential belongs to the live session, outside plugin data.json. */
export function settingsForStorage(settings: Settings): Omit<Settings, 'githubToken'> {
  const { githubToken: _token, ...data } = settings;
  return data;
}

const noteDirectory = z.string().max(1024).transform((value, ctx) => {
  try {
    return vaultNotePath(value);
  } catch {
    ctx.addIssue({ code: 'custom', message: '请选择 Vault 内的普通相对目录' });
    return z.NEVER;
  }
});

const discoveryFeedsSchema = z.string().trim().max(8192).transform((value, ctx) => {
  try {
    if (value) parseDiscoveryFeedsSetting(value);
    return value;
  } catch (error) {
    ctx.addIssue({ code: 'custom', message: error instanceof Error ? error.message : '跨界精选自定义源池包含无效链接' });
    return z.NEVER;
  }
});

const phase3Settings = z.object({
  readingsDirectory: noteDirectory.default(settingsDefaults.readingsDirectory),
  wikiDirectory: noteDirectory.default(settingsDefaults.wikiDirectory),
  initializedNoteDirectories: z.array(noteDirectory).max(100).default([]),
  githubToken: z.string().trim().max(512).refine(token => !token || githubTokenPattern.test(token), 'GitHub Token 格式无效').default(''),
  discoveryTopN: z.number().int().min(3).max(20).default(5),
  discoveryInterests: z.string().trim().max(1000).default(''),
  discoveryFeeds: discoveryFeedsSchema.default(''),
  discoveryWebSearch: z.boolean().default(false),
  guideProtocol: llmProtocolSchema.default('openai-chat'),
  guidePreset: z.string().trim().pipe(modelPresetSchema).default(''),
});
export function apiBase(value: string): string {
  const url = new URL(webUrl.parse(value.trim()));
  if (url.search || url.hash) throw new Error('API 基础地址不能包含查询参数或锚点');
  if (url.protocol !== 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) throw new Error('远程服务必须使用 HTTPS');
  return url.toString().replace(/\/+$/, '');
}
export function parseSettings(input: unknown): Settings {
  const values = z.object({ directory:z.string(),serviceUrl:z.string(),serviceToken:z.string().max(8192),guideUrl:z.string().default(settingsDefaults.guideUrl),guideModel:z.string().trim().max(240).default(settingsDefaults.guideModel),guideKey:z.string().max(8192).default(''),dailyBudget:z.number().int().min(5).max(180).default(50),dailyMaxItems:z.number().int().min(1).max(5).default(3),learningGoals:z.string().trim().min(1).max(2000).default(defaultLearningGoals),dailyAiLimit:z.number().int().min(1).max(5).default(1),autoDailyAi:z.boolean().default(false),autoSync:z.boolean().default(true),syncIntervalMinutes:z.number().int().min(1).max(60).default(5) }).parse(input);
  const exploration = z.object({ autoExplore: z.boolean().default(false), searchProvider: z.enum(explorationProviders).default(settingsDefaults.searchProvider), searchKey: z.string().max(8192).default(''), searchQueries: z.string().trim().min(2).max(500).default(settingsDefaults.searchQueries), explorationGoals: z.string().trim().min(1).max(2000).default(settingsDefaults.explorationGoals), discoveryTopics: discoveryTopicsSchema.default([...dailyDiscoveryTopics]), explorationMaxItems: z.number().int().min(minDiscoveryTarget).max(maxDiscoveryTarget).default(defaultDiscoveryTarget), xEnabled: z.boolean().default(true), xProvider: z.enum(['free', 'socialdata']).default('free'), socialDataKey: z.string().max(8192).default('') }).parse(input);
  const queries = exploration.searchQueries.split('\n').map(value => value.trim()).filter(Boolean);
  if (!exploration.discoveryTopics.some(topic => topic !== 'industry')) throw new Error('请至少保留一个行业动态以外的主题。');
  const location = z.string().trim().max(1024);
  const storage=z.object({initializedArchives:z.array(z.string().max(2048)).max(200).default([]),archiveDirectory:location.default(''),interfaceLanguage:z.enum(['system','zh','en']).default('system'),initializedDirectories:z.array(z.string()).max(100).default([]),directoryApproved:z.boolean().default(false),
    wikiLocation: location.default(''),knownWikiLocations:z.array(location.min(1)).max(100).default([]),
    knownArchiveDirectories:z.array(location.min(1)).max(200).default([]),
    relocatedArchives:z.record(z.string().regex(/^Guanlan-[a-f0-9]{20}\/.+$/),z.string().transform(readingRoot)).default({}),
  }).parse(input);
  const preferences=z.object({recommendationMode:z.enum(['mixed','x']).default('mixed'),xProfile:z.string().trim().max(1000).default(defaultXProfile),xFill:z.boolean().default(true)}).parse(input);parseXProfile(preferences.xProfile).forEach(profileQuery);
  const history=z.object({historyMaxItems:z.number().int().min(1).max(maxHistoryItems).default(2),historyPreferences:historyPreferencesSchema.default(defaultHistoryPreferences),
    updatesPreferences:updatesPreferencesSchema.default(defaultUpdatesPreferences),projectAuto:z.boolean().default(false),projectInterests:z.string().trim().max(1400).default(''),
  }).parse(input);
  const v2 = z.object({
    onboardingCompleted: z.boolean().default(false),
    companionEnabled: z.boolean().default(false),
    usePluginPool: z.boolean().default(true),
    directSources: z.array(directSourceSettingSchema).max(500).default([]),
  }).parse(input);
  storage.initializedDirectories=[...new Set(storage.initializedDirectories.map(readingRoot))];
  if (!queries.length || queries.length > 2 || queries.some(value => value.length < 2 || value.length > 240)) throw new Error('探索关键词需要1～2行，每行2～240字符');
  const parsedPhase3 = phase3Settings.parse(input);
  const rLower = parsedPhase3.readingsDirectory.toLowerCase();
  const wLower = parsedPhase3.wikiDirectory.toLowerCase();
  if (rLower === wLower || rLower.startsWith(wLower + '/') || wLower.startsWith(rLower + '/')) {
    throw new Error('精读卡目录与主题 Wiki 目录不能相同或互相包含，请选择两个独立目录');
  }
  return { ...values, ...exploration,...storage,...history,...preferences,...v2,...parsedPhase3, socialDataKey: exploration.socialDataKey.trim(), searchKey: exploration.searchKey.trim(), searchQueries: queries.join('\n'), directory:readingRoot(values.directory.trim()),serviceUrl:apiBase(values.serviceUrl),serviceToken:values.serviceToken.trim(),guideUrl:values.guideUrl.trim() ? apiBase(values.guideUrl) : '',guideKey:values.guideKey.trim() };
}
export function restoreSettings(input: unknown): { settings: Settings; repaired: boolean; migrated: boolean } {
  const settings = structuredClone(settingsDefaults);
  if (input == null) {
    settings.guideModel = '';
    return { settings, repaired: false, migrated: false };
  }
  if (typeof input !== 'object' || Array.isArray(input)) {
    settings.autoSync = settings.autoExplore = settings.autoDailyAi = false;
    return { settings, repaired: true, migrated: false };
  }
  let repaired = false;
  const rawMap = input as Record<string, unknown>;
  // Restore and de-overlap note directories FIRST so subsequent whole-object field checks
  // never fail and wipe unrelated settings when readingsDirectory/wikiDirectory overlap.
  for (const dirKey of ['readingsDirectory', 'wikiDirectory'] as const) {
    const dirVal = rawMap[dirKey];
    if (dirVal === undefined) continue;
    try { settings[dirKey] = noteDirectory.parse(dirVal); } catch { repaired = true; }
  }
  const rRestored = settings.readingsDirectory.toLowerCase();
  const wRestored = settings.wikiDirectory.toLowerCase();
  if (rRestored === wRestored || rRestored.startsWith(wRestored + '/') || wRestored.startsWith(rRestored + '/')) {
    settings.readingsDirectory = settingsDefaults.readingsDirectory;
    settings.wikiDirectory = settingsDefaults.wikiDirectory;
    repaired = true;
  }
  for (const key of Object.keys(settings) as (keyof Settings)[]) {
    if (key === 'githubToken' || key === 'readingsDirectory' || key === 'wikiDirectory') continue;
    const value = rawMap[key];
    if (value === undefined) continue;
    if (key === 'explorationMaxItems' && typeof value === 'number' && Number.isInteger(value) && value >= 1 && value < minDiscoveryTarget) continue;
    if (key === 'discoveryTopics' && Array.isArray(value) && value.length === legacyDiscoveryTopics.length && legacyDiscoveryTopics.every(id => value.includes(id))) continue;
    if (key === 'directSources' && Array.isArray(value)) {
      const recovered: DirectSourceSetting[] = [];
      if (value.length > 500) repaired = true;
      for (const rawEntry of value.slice(0, 500)) {
        if (rawEntry && typeof rawEntry === 'object' && !Array.isArray(rawEntry)) {
          const source = { ...(rawEntry as Record<string, unknown>) };
          // Recover optional preferences and receipts independently of the source's identity.
          for (const field of ['autoFetchFullText', 'etag', 'lastModified', 'lastAttemptAt', 'lastSuccessAt', 'lastErrorCode', 'lastErrorMessage', 'lastImportedCount'] as const) {
            if (directSourceSettingSchema.shape[field].safeParse(source[field]).success) continue;
            delete source[field];
            repaired = true;
          }
          const parsed = directSourceSettingSchema.safeParse(source);
          if (parsed.success) {
            recovered.push(parsed.data);
            continue;
          }
        }
        repaired = true;
      }
      settings.directSources = recovered;
      continue;
    }
    try {
      Object.assign(settings, { [key]: parseSettings({ ...settings, [key]: value })[key] });
    } catch {
      if (key === 'guideUrl') settings.guideUrl = '';
      repaired = true;
    }
  }
  // Smoothly preserve legacy users' existing corpus/companion setup without re-onboarding
  const rawObj = input as Record<string, unknown>;
  if (rawObj.onboardingCompleted === undefined && (settings.initializedDirectories.length > 0 || settings.initializedArchives.length > 0 || Boolean(settings.archiveDirectory) || settings.directSources.length > 0)) {
    settings.onboardingCompleted = true;
  }
  if (rawObj.usePluginPool === undefined && (Boolean(settings.archiveDirectory) || settings.initializedDirectories.length > 0)) {
    settings.usePluginPool = false;
  }
  if (rawObj.companionEnabled === undefined && Boolean(settings.serviceToken)) {
    settings.companionEnabled = true;
  }
  // A repaired connection/path must not cause writes to a fallback directory.
  if(repaired){settings.autoSync=false;settings.autoExplore=false;settings.autoDailyAi=false;settings.projectAuto=false;}
  return { settings, repaired, migrated: ['modelUrl', 'model', 'modelKey'].some(key => Object.hasOwn(input, key)) };
}
export function dailyOptions(settings: Settings) { return dailyOptionsSchema.parse({ budgetMinutes: settings.dailyBudget, maxItems: settings.dailyMaxItems, goals: settings.learningGoals }); }
export function settingsError(error: unknown, translate: (key: string) => string = key => key): string {
  if (error instanceof z.ZodError) {
    const labels: Record<string, string> = {
      directory: '阅读目录', archiveDirectory: '语料库路径', wikiLocation: '知识库路径', interfaceLanguage: '界面语言',
      serviceUrl: '材料服务地址', serviceToken: '材料服务令牌', guideUrl: 'API 地址', guideModel: '模型 ID',
      guideKey: 'API 密钥', guideProtocol: 'API 协议', guidePreset: '服务商', dailyBudget: '每日正文阅读预算', dailyMaxItems: '每日主要材料上限',
      dailyAiLimit: '每日 AI 批次上限', syncIntervalMinutes: '自动同步间隔', learningGoals: '学习目标与起点',
      discoveryTopics: '旧版发现主题', explorationMaxItems: '旧版发现条数', searchQueries: '探索关键词',
      explorationGoals: '探索兴趣与内容偏好', searchKey: '搜索 API Key', socialDataKey: 'SocialData API Key',
      projectInterests: '想看哪些项目', historyMaxItems: '历史推荐条数', historyPreferences: '历史推荐偏好',
      updatesPreferences: '订阅更新偏好', xProfile: 'X 兴趣组',
      readingsDirectory: '精读卡目录', wikiDirectory: '主题 Wiki 目录', githubToken: 'GitHub Token',
      discoveryTopN: '跨界精选条数', discoveryInterests: '跨界精选兴趣', discoveryFeeds: '跨界精选自定义源池',
    };
    const fields = [...new Set(error.issues.map(issue => translate(labels[String(issue.path[0])] ?? '设置项')))].join(translate('、'));
    return translate('请检查以下设置项并重试。配置未保存。{0}').replace('{0}', () => fields);
  }
  return translate(error instanceof Error ? error.message : '配置未保存');
}
export async function withTimeout<T>(work: Promise<T>, milliseconds: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { return await Promise.race([work,new Promise<never>((_resolve,reject)=> { timer=setTimeout(()=>reject(new Error(message)),milliseconds); })]); }
  finally { clearTimeout(timer); }
}
