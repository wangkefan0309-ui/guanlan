import type { LlmProtocol } from './phase35-contract';

interface ModelPreset {
  id: string;
  name: string;
  protocol: LlmProtocol;
  endpointUrl: string;
  modelPlaceholder: string;
  allowEmptyKey: boolean;
}

const CUSTOM_PRESET = { id: 'custom', name: 'Custom', protocol: 'openai-chat', endpointUrl: '', modelPlaceholder: '', allowEmptyKey: false } as const;

export const MODEL_PRESETS = [
  { id: 'openai', name: 'OpenAI', protocol: 'openai-chat', endpointUrl: 'https://api.openai.com/v1', modelPlaceholder: 'gpt-6-luna', allowEmptyKey: false },
  { id: 'anthropic', name: 'Anthropic', protocol: 'anthropic-messages', endpointUrl: 'https://api.anthropic.com', modelPlaceholder: 'claude-sonnet-5', allowEmptyKey: false },
  { id: 'gemini', name: 'Gemini', protocol: 'gemini-content', endpointUrl: 'https://generativelanguage.googleapis.com/v1beta', modelPlaceholder: 'gemini-4-hydrogen', allowEmptyKey: false },
  { id: 'deepseek', name: 'DeepSeek', protocol: 'openai-chat', endpointUrl: 'https://api.deepseek.com', modelPlaceholder: 'deepseek-flash', allowEmptyKey: false },
  { id: 'openrouter', name: 'OpenRouter', protocol: 'openai-chat', endpointUrl: 'https://openrouter.ai/api/v1', modelPlaceholder: 'openai/gpt-5.4-mini', allowEmptyKey: false },
  { id: 'siliconflow', name: 'SiliconFlow', protocol: 'openai-chat', endpointUrl: 'https://api.siliconflow.com/v1', modelPlaceholder: 'Qwen/Qwen3-32B', allowEmptyKey: false },
  { id: 'ollama', name: 'Ollama', protocol: 'openai-chat', endpointUrl: 'http://127.0.0.1:11434/v1', modelPlaceholder: 'qwen2.5:7b', allowEmptyKey: true },
  CUSTOM_PRESET,
] as const satisfies readonly ModelPreset[];

export type ModelPresetId = typeof MODEL_PRESETS[number]['id'];

export const MODEL_PROTOCOLS = {
  'openai-chat': 'OpenAI Chat Completions',
  'anthropic-messages': 'Anthropic Messages',
  'gemini-content': 'Gemini GenerateContent',
} as const satisfies Record<LlmProtocol, string>;

export interface ModelConnectionDraft {
  guidePreset: ModelPresetId | '';
  guideProtocol: LlmProtocol;
  guideUrl: string;
  guideModel: string;
  guideKey: string;
}

export function modelPresetFor(draft: Pick<ModelConnectionDraft, 'guidePreset' | 'guideProtocol' | 'guideUrl'>) {
  const preset = MODEL_PRESETS.find(candidate => draft.guidePreset
    ? candidate.id === draft.guidePreset
    : candidate.endpointUrl === draft.guideUrl.trim().replace(/\/+$/, ''));
  return preset?.protocol === draft.guideProtocol ? preset : CUSTOM_PRESET;
}

export function applyModelPreset(draft: ModelConnectionDraft, id: ModelPresetId, protocol = draft.guideProtocol): ModelConnectionDraft {
  const preset = MODEL_PRESETS.find(candidate => candidate.id === id)!;
  const guideProtocol = id === 'custom' ? protocol : preset.protocol;
  if (modelPresetFor(draft).id === id && guideProtocol === draft.guideProtocol) {
    return { ...draft, guidePreset: id };
  }
  return {
    ...draft,
    guidePreset: id,
    guideProtocol,
    guideUrl: id === 'custom' ? draft.guideUrl : preset.endpointUrl,
    guideModel: id === 'custom' ? draft.guideModel : '',
    guideKey: '',
  };
}

function endpointOrigin(value: string): string | undefined {
  try { return new URL(value.trim()).origin; } catch { return undefined; }
}

export function sameModelDestination(before: ModelConnectionDraft, after: ModelConnectionDraft): boolean {
  const origin = endpointOrigin(before.guideUrl);
  return Boolean(origin && origin === endpointOrigin(after.guideUrl)
    && before.guideProtocol === after.guideProtocol && modelPresetFor(before).id === modelPresetFor(after).id);
}

export function updateModelEndpoint(draft: ModelConnectionDraft, guideUrl: string): ModelConnectionDraft {
  return {
    ...draft,
    guidePreset: modelPresetFor(draft).id,
    guideUrl,
    guideKey: endpointOrigin(draft.guideUrl) === endpointOrigin(guideUrl) ? draft.guideKey : '',
  };
}
