import { describe, expect, it } from 'vitest';
import { MODEL_PRESETS, applyModelPreset, modelPresetFor, sameModelDestination, updateModelEndpoint } from '../src/core/model-presets';
import type { ModelConnectionDraft } from '../src/core/model-presets';

const existing = {
  guidePreset: '',
  guideProtocol: 'openai-chat',
  guideUrl: 'https://api.deepseek.com',
  guideModel: 'my-model',
  guideKey: 'existing-secret',
} satisfies ModelConnectionDraft;

describe('Model presets', () => {
  it('provides each protocol and allows a blank key only for the Ollama preset', () => {
    expect(MODEL_PRESETS.map(preset => preset.id)).toEqual([
      'openai', 'anthropic', 'gemini', 'deepseek', 'openrouter', 'siliconflow', 'ollama', 'custom',
    ]);
    expect(MODEL_PRESETS.filter(preset => preset.allowEmptyKey).map(preset => preset.id)).toEqual(['ollama']);
    expect(applyModelPreset(existing, 'anthropic')).toEqual({
      guidePreset: 'anthropic', guideProtocol: 'anthropic-messages', guideUrl: 'https://api.anthropic.com',
      guideModel: '', guideKey: '',
    });
    expect(applyModelPreset(existing, 'gemini')).toMatchObject({
      guidePreset: 'gemini', guideProtocol: 'gemini-content', guideUrl: 'https://generativelanguage.googleapis.com/v1beta',
    });
    expect(existing.guideKey).toBe('existing-secret');
  });

  it('keeps existing fields on the same preset and clears the key on a provider or protocol change', () => {
    expect(modelPresetFor(existing).id).toBe('deepseek');
    expect(applyModelPreset(existing, 'deepseek')).toEqual({ ...existing, guidePreset: 'deepseek' });
    expect(applyModelPreset(existing, 'openai')).toMatchObject({ guideProtocol: 'openai-chat', guideKey: '', guideModel: '' });
    const custom = applyModelPreset(existing, 'custom', 'anthropic-messages');
    expect(custom).toEqual({ ...existing, guidePreset: 'custom', guideProtocol: 'anthropic-messages', guideKey: '' });
    expect(applyModelPreset({ ...custom, guideKey: 'new-secret' }, 'custom', 'gemini-content').guideKey).toBe('');
    expect(sameModelDestination(existing, custom)).toBe(false);
  });

  it('keeps a key while editing the same origin and clears it even after an incomplete address edit', () => {
    const withinOrigin = updateModelEndpoint(existing, 'https://api.deepseek.com/v1');
    expect(withinOrigin.guideKey).toBe('existing-secret');
    expect(sameModelDestination(existing, withinOrigin)).toBe(true);
    expect(updateModelEndpoint(existing, 'https://api.deepseek.com:8443').guideKey).toBe('');
    const incomplete = updateModelEndpoint(existing, 'https://');
    expect(updateModelEndpoint(incomplete, existing.guideUrl).guideKey).toBe('');
  });
});
