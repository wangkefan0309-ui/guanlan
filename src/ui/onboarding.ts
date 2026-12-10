import { MODEL_PRESETS, MODEL_PROTOCOLS, applyModelPreset, modelPresetFor, sameModelDestination, updateModelEndpoint } from '../core/model-presets';
import type { ModelConnectionDraft, ModelPresetId } from '../core/model-presets';
import type { LlmProtocol } from '../core/phase35-contract';
import { readerLanguage, uiText } from './i18n';

export interface OnboardingPresetPack {
  id: string;
  name: { zh: string; en: string };
  description: { zh: string; en: string };
  sources: Array<{
    name: string;
    url: string;
    kind: 'rss' | 'youtube' | 'podcast' | 'reddit' | 'wechat-rss';
    category: string;
  }>;
}

export interface OnboardingSyncProgress {
  done: number;
  total: number;
  sourceName: string;
  imported: number;
  status: 'ok' | 'not_modified' | 'error';
  errorMessage?: string;
}

export interface OnboardingModelConfig extends ModelConnectionDraft {
  keepSavedKey: boolean;
}

export interface OnboardingHost {
  presetPacks: OnboardingPresetPack[];
  initialAiConfig?: Pick<ModelConnectionDraft, 'guideUrl' | 'guideModel'>
    & Partial<Pick<ModelConnectionDraft, 'guideProtocol' | 'guidePreset'>>
    & { hasKey: boolean };
  applySelectedPacks(packIds: string[], customUrl?: string): Promise<number>;
  importOpmlFile(): Promise<number>;
  runInitialSync(onProgress: (progress: OnboardingSyncProgress) => void): Promise<{ totalSources: number; totalImported: number; errors: number }>;
  saveOptionalAiConfig(config: OnboardingModelConfig): Promise<void>;
  testOptionalAiConfig?(config: OnboardingModelConfig): Promise<number>;
  finishOnboarding(): Promise<void>;
  setIcon?(element: HTMLElement, icon: string): void;
}

export class OnboardingView {
  private step: 1 | 2 | 3 = 1;
  private selectedPacks = new Set<string>();
  private customUrl = '';
  private opmlCount = 0;
  private busy = false;
  private finishing = false;
  private finished = false;
  private statusText = '';
  private statusIsError = false;
  private syncLogs: OnboardingSyncProgress[] = [];
  private importedSoFar = 0;
  private ai: ModelConnectionDraft;
  private keepSavedKey: boolean;
  private testing = false;
  private modelRevision = 0;

  constructor(private readonly root: HTMLElement, private readonly host: OnboardingHost) {
    const firstPack = host.presetPacks[0];
    if (firstPack) this.selectedPacks.add(firstPack.id);
    this.ai = {
      guidePreset: host.initialAiConfig?.guidePreset ?? 'deepseek',
      guideProtocol: host.initialAiConfig?.guideProtocol ?? 'openai-chat',
      guideUrl: host.initialAiConfig?.guideUrl ?? 'https://api.deepseek.com',
      guideModel: host.initialAiConfig?.guideModel ?? '',
      guideKey: '',
    };
    this.keepSavedKey = Boolean(host.initialAiConfig?.hasKey);
    this.render();
  }

  private el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
    const node = this.root.ownerDocument.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    return node;
  }

  private setStatus(text: string, isError = false) {
    this.statusText = text;
    this.statusIsError = isError;
    this.render();
  }

  private displayError(error: unknown) {
    this.setStatus(error instanceof Error ? error.message : uiText('操作失败，请重试。'), true);
  }

  private async finish() {
    if (this.finishing || this.finished) return;
    this.finishing = true;
    try {
      await this.host.finishOnboarding();
      this.finished = true;
    } catch (error) {
      this.finishing = false;
      this.displayError(error);
    } finally {
      this.finishing = false;
    }
  }

  render() {
    if (this.finishing || this.finished) return;
    const wrap = this.el('div', 'gl-onboarding');
    const header = this.el('div', 'gl-onboarding-header');
    header.append(
      this.el('h1', 'gl-onboarding-title', uiText('潮池')),
      this.el('p', 'gl-onboarding-sub', uiText('订阅和剪藏保存在独立信息池里。读到想留下的内容，再整理成笔记。')),
    );

    const steps = this.el('div', 'gl-steps');
    for (const [step, label, icon] of [
      [1, '选择订阅', 'rss'], [2, '同步订阅', 'refresh-cw'], [3, '连接 AI（可选）', 'sliders-horizontal'],
    ] as const) {
      const chip = this.el('div', 'gl-step-pill');
      chip.classList.toggle('is-active', this.step === step);
      chip.classList.toggle('is-done', this.step > step);
      if (this.step === step) chip.setAttribute('aria-current', 'step');
      if (this.host.setIcon) {
        const iconEl = this.el('span');
        iconEl.setAttribute('aria-hidden', 'true');
        this.host.setIcon(iconEl, icon);
        chip.append(iconEl, ' ');
      }
      chip.append(uiText(label));
      steps.append(chip);
    }
    wrap.append(header, steps);

    if (this.statusText) {
      const banner = this.el('div', this.statusIsError ? 'gl-banner is-error' : 'gl-banner', this.statusText);
      banner.setAttribute('role', 'status');
      wrap.append(banner);
    }

    const body = this.el('div', 'gl-onboarding-card');
    if (this.step === 1) this.renderStep1(body);
    else if (this.step === 2) this.renderStep2(body);
    else this.renderStep3(body);
    wrap.append(body);
    this.root.replaceChildren(wrap);
  }

  private renderStep1(container: HTMLElement) {
    const lang = readerLanguage();
    container.append(this.el('h2', '', uiText('花 30 秒选一组订阅')));
    const grid = this.el('div', 'gl-pack-grid');
    for (const pack of this.host.presetPacks) {
      const card = this.el('button', 'gl-pack-card');
      card.type = 'button';
      const setSelected = (selected: boolean) => {
        card.classList.toggle('is-selected', selected);
        card.setAttribute('aria-pressed', String(selected));
      };
      setSelected(this.selectedPacks.has(pack.id));
      const top = this.el('div', 'gl-pack-top');
      top.append(this.el('strong', '', pack.name[lang]), this.el('span', 'gl-chip', uiText('{0} 个来源', pack.sources.length)));
      card.append(
        top,
        this.el('p', 'gl-pack-desc', pack.description[lang]),
        this.el('div', 'gl-pack-samples', pack.sources.slice(0, 3).map(source => source.name).join(' · ')),
      );
      card.addEventListener('click', () => {
        if (this.busy) return;
        const selected = !this.selectedPacks.delete(pack.id);
        if (selected) this.selectedPacks.add(pack.id);
        setSelected(selected);
      });
      grid.append(card);
    }
    container.append(grid);

    const extra = this.el('div', 'gl-onboarding-extra');
    const urlLabel = uiText('RSS 或 YouTube 频道链接（可选）');
    const urlInput = this.el('input', 'gl-input');
    urlInput.type = 'url';
    urlInput.setAttribute('aria-label', urlLabel);
    urlInput.placeholder = 'https://example.com/feed.xml';
    urlInput.value = this.customUrl;
    urlInput.addEventListener('input', () => { this.customUrl = urlInput.value; });
    extra.append(this.el('span', 'gl-field-label', urlLabel), urlInput);

    const opmlRow = this.el('div', 'gl-row-actions');
    const opml = this.el('button', 'gl-button', uiText('导入 OPML'));
    opml.type = 'button';
    opml.disabled = this.busy;
    opml.addEventListener('click', async () => {
      if (this.busy) return;
      this.busy = true;
      this.render();
      try {
        this.opmlCount += await this.host.importOpmlFile();
      } catch (error) {
        this.displayError(error);
      } finally {
        this.busy = false;
        this.render();
      }
    });
    opmlRow.append(opml);
    if (this.opmlCount > 0) opmlRow.append(this.el('span', 'gl-muted', uiText('已导入 {0} 个订阅', this.opmlCount)));
    extra.append(opmlRow);
    container.append(extra);

    const footer = this.el('div', 'gl-onboarding-footer');
    const skip = this.el('button', 'gl-text-button', uiText('跳过，进入工作台'));
    skip.type = 'button';
    skip.disabled = this.busy;
    skip.addEventListener('click', () => { void this.finish(); });
    const next = this.el('button', 'gl-button gl-primary', uiText('下一步，同步订阅'));
    next.type = 'button';
    next.disabled = this.busy;
    next.addEventListener('click', () => { void this.startInitialFetch(); });
    footer.append(skip, next);
    container.append(footer);
  }

  private async startInitialFetch() {
    if (this.busy) return;
    const custom = this.customUrl.trim();
    if (!this.selectedPacks.size && !custom && !this.opmlCount) {
      this.setStatus(uiText('选一组订阅、填入链接，或先跳过。'), true);
      return;
    }
    this.busy = true;
    this.statusText = '';
    this.syncLogs = [];
    this.importedSoFar = 0;
    this.render();
    try {
      await this.host.applySelectedPacks([...this.selectedPacks], custom || undefined);
      this.step = 2;
      this.render();

      const { totalImported, errors } = await this.host.runInitialSync(progress => {
        this.syncLogs.push(progress);
        this.importedSoFar += progress.imported;
        this.render();
      });
      this.importedSoFar = totalImported;
      if (errors) {
        this.statusText = uiText('{0} 个订阅同步失败，可在订阅页重试。', errors);
        this.statusIsError = !totalImported;
      }
    } catch (error) {
      this.displayError(error);
    } finally {
      this.busy = false;
      this.render();
    }
  }

  private renderStep2(container: HTMLElement) {
    const waiting = this.busy && !this.importedSoFar;
    const empty = !this.busy && !this.importedSoFar;
    container.append(this.el('h2', '', waiting ? uiText('正在同步订阅…')
      : empty ? uiText('暂时没有新内容') : uiText('已收到 {0} 篇内容', this.importedSoFar)));

    const logs = this.el('div', 'gl-sync-log');
    for (const item of this.syncLogs) {
      const row = this.el('div', 'gl-sync-log-row is-' + item.status);
      const badge = item.status === 'ok' ? uiText('+{0} 篇', item.imported)
        : item.status === 'not_modified' ? uiText('已是最新') : uiText('失败');
      row.append(
        this.el('span', 'gl-sync-log-name', item.sourceName),
        this.el('span', 'gl-sync-log-badge', item.errorMessage ? badge + ' · ' + item.errorMessage : badge),
      );
      logs.append(row);
    }
    container.append(logs);

    const footer = this.el('div', 'gl-onboarding-footer');
    const actions = this.el('div', 'gl-row-actions');
    if (empty) {
      const retry = this.el('button', 'gl-button', uiText('重试同步'));
      retry.type = 'button';
      retry.addEventListener('click', () => { void this.startInitialFetch(); });
      actions.append(retry);
    }
    const ai = this.el('button', 'gl-button', uiText('连接 AI（可选）'));
    ai.type = 'button';
    ai.disabled = this.busy;
    ai.addEventListener('click', () => {
      this.step = 3;
      this.setStatus('');
    });
    actions.append(ai);

    const enter = this.el('button', 'gl-button gl-primary', uiText(empty ? '进入工作台' : '立即开始阅读'));
    enter.type = 'button';
    enter.disabled = waiting;
    enter.addEventListener('click', () => { void this.finish(); });
    footer.append(actions, enter);
    container.append(footer);
  }

  private modelConfig(): OnboardingModelConfig {
    return { ...this.ai, keepSavedKey: this.keepSavedKey && !this.ai.guideKey.trim() };
  }

  private renderStep3(container: HTMLElement) {
    container.append(
      this.el('h2', '', uiText('连接 AI 模型')),
      this.el('p', 'gl-muted', uiText('连接模型后可使用 AI 伴读、精读卡和跨界精选。')),
    );
    const form = this.el('div', 'gl-form');
    const addField = <T extends HTMLElement>(label: string, control: T) => {
      control.setAttribute('aria-label', uiText(label));
      form.append(this.el('span', 'gl-field-label', uiText(label)), control);
      return control;
    };
    const addOption = (select: HTMLSelectElement, value: string, label: string) => {
      const option = this.el('option', '', label);
      option.value = value;
      select.append(option);
    };

    const provider = addField('服务商', this.el('select', 'gl-input'));
    for (const preset of MODEL_PRESETS) addOption(provider, preset.id, preset.id === 'custom' ? uiText('自定义') : preset.name);
    const protocol = addField('API 协议', this.el('select', 'gl-input'));
    for (const [id, label] of Object.entries(MODEL_PROTOCOLS)) addOption(protocol, id, label);
    const url = addField('API 地址', this.el('input', 'gl-input'));
    url.type = 'url';
    const model = addField('模型 ID', this.el('input', 'gl-input'));
    model.type = 'text';
    const key = addField('API 密钥', this.el('input', 'gl-input'));
    key.type = 'password';
    key.autocomplete = 'off';
    const connectionStatus = this.el('p', 'gl-muted');
    connectionStatus.setAttribute('role', 'status');
    const selectOption = (select: HTMLSelectElement, value: string) => {
      const option = Array.from(select.options).find(entry => entry.value === value);
      if (option) option.selected = true;
    };

    const populate = () => {
      const preset = modelPresetFor(this.ai);
      selectOption(provider, preset.id);
      selectOption(protocol, this.ai.guideProtocol);
      url.value = this.ai.guideUrl;
      url.placeholder = preset.endpointUrl || 'https://';
      model.value = this.ai.guideModel;
      model.placeholder = preset.modelPlaceholder;
      key.value = this.ai.guideKey;
      key.placeholder = this.keepSavedKey ? uiText('已保存密钥，可留空') : '';
    };
    const edit = (draft: ModelConnectionDraft) => {
      this.keepSavedKey &&= sameModelDestination(this.ai, draft);
      this.ai = draft;
      this.modelRevision++;
      connectionStatus.textContent = '';
      connectionStatus.classList.remove('is-error');
    };
    provider.addEventListener('change', () => { edit(applyModelPreset(this.ai, provider.value as ModelPresetId)); populate(); });
    protocol.addEventListener('change', () => { edit(applyModelPreset(this.ai, 'custom', protocol.value as LlmProtocol)); populate(); });
    url.addEventListener('input', () => {
      edit(updateModelEndpoint(this.ai, url.value));
      key.value = this.ai.guideKey;
      if (!this.keepSavedKey) key.placeholder = '';
    });
    model.addEventListener('input', () => { edit({ ...this.ai, guideModel: model.value }); });
    key.addEventListener('input', () => { edit({ ...this.ai, guideKey: key.value }); });
    populate();
    container.append(form, connectionStatus);

    const footer = this.el('div', 'gl-onboarding-footer');
    const skip = this.el('button', 'gl-text-button', uiText('跳过，进入工作台'));
    skip.type = 'button';
    skip.disabled = this.busy;
    skip.addEventListener('click', () => { void this.finish(); });
    footer.append(skip);

    const testConnection = this.host.testOptionalAiConfig;
    if (testConnection) {
      const test = this.el('button', 'gl-button', uiText('测试连接'));
      test.type = 'button';
      test.disabled = this.testing || this.busy;
      test.title = uiText('用当前填写的值发一条短消息。测试可能消耗少量额度。');
      test.addEventListener('click', async () => {
        if (this.testing || this.busy) return;
        this.testing = true;
        test.disabled = true;
        const revision = this.modelRevision;
        connectionStatus.classList.remove('is-error');
        connectionStatus.textContent = uiText('正在测试连接…');
        try {
          const latency = await testConnection(this.modelConfig());
          if (revision === this.modelRevision) connectionStatus.textContent = uiText('连接成功，用时 {0} 毫秒。', latency);
        } catch (error) {
          if (revision === this.modelRevision) {
            connectionStatus.classList.add('is-error');
            connectionStatus.textContent = error instanceof Error ? error.message : uiText('连接测试失败，请检查模型配置。');
          }
        } finally {
          this.testing = false;
          test.disabled = false;
        }
      });
      footer.append(test);
    }

    const save = this.el('button', 'gl-button gl-primary', uiText('保存并开始阅读'));
    save.type = 'button';
    save.disabled = this.busy;
    save.addEventListener('click', async () => {
      if (this.busy) return;
      this.busy = true;
      this.render();
      try {
        await this.host.saveOptionalAiConfig(this.modelConfig());
        await this.finish();
      } catch (error) {
        this.displayError(error);
      } finally {
        this.busy = false;
        this.render();
      }
    });
    footer.append(save);
    container.append(footer);
  }
}
