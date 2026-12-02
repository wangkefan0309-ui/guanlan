import { readerLanguage, uiText } from '../ui/i18n';
import { readerWriting } from '../core/reader-writing';
import type { WikiTarget } from '../core/portable-wiki';
import type { App } from 'obsidian';
import { knowledgePending, type KnowledgeMode, type KnowledgePipeline, type KnowledgeReceipt } from '../core/knowledge';
import type { ReadingItem } from '../core/model';
import { z } from 'zod';
import { withTimeout } from '../core/settings';
import { asList, asRecord, asText, field } from '../core/structured';

// Bump the adapter revision when its contract changes. A local check only
// verifies this interface contract; it does not claim a successful model run.
const compatibilitySchema=z.object({adapter:z.literal(1),version:z.string().min(1).max(100),verifiedAt:z.iso.datetime()});
type CompatibilityReceipt=z.infer<typeof compatibilitySchema>;
export interface ClaudianVerificationStore {
  load():Promise<unknown>;
  save(receipt:CompatibilityReceipt):Promise<void>;
}

// The bridge only depends on this subset of the verified Claudian interface.
// Keep native instances intact so their methods retain their receiver.
interface ConversationHost {
  createConversation(options: { providerId: string; selectedModel: string; linkedContentPath: string }): unknown;
  renameConversation(id: string, title: string): unknown;
  getConversationSummary(id: string): unknown;
  getConversationList(): unknown;
  getConversationSync(id: string): unknown;
  conversationLifecycle?: { isRunning(id: string): boolean };
}

interface ChatTab {
  conversationId?: string | null;
  state?: { messages?: unknown[]; isStreaming?: boolean };
  controllers?: {
    drafts?: { capture(): unknown };
    inputController?: { sendMessage(): unknown };
    sideChatController?: { destination?: unknown };
  };
}

interface ClaudianView {
  plugin?: ConversationHost;
  getTabManager(): {
    getActiveTab(): ChatTab | null | undefined;
    openConversation(id: string): unknown;
    createTab?(): unknown;
  } | null | undefined;
  appendToActiveInput(text: string): boolean;
  focusActiveInput(): void;
}

interface ClaudianViews {
  activateView(): unknown;
  getView(): ClaudianView | null | undefined;
}

interface RegisteredClaudian {
  settings?: { lastSelectedChatModel?: unknown };
  manifest?: { version?: unknown };
  views?: Partial<ClaudianViews>;
  chatHost?: ConversationHost;
}

type ConfiguredClaudian = RegisteredClaudian & {
  settings: NonNullable<RegisteredClaudian['settings']>;
  views: ClaudianViews;
};

function isDraft(value: unknown): value is { content: string; images: unknown[] } {
  const draft = asRecord(value);
  return typeof draft?.content === 'string' && Array.isArray(draft.images);
}

function selectedModel(plugin: ConfiguredClaudian) {
  const selection = asRecord(plugin.settings.lastSelectedChatModel);
  const providerId = asText(selection?.providerId), model = asText(selection?.model);
  return providerId && model ? { providerId, model } : null;
}

function conversationReferences(host: ConversationHost | null | undefined) {
  const list: unknown = host?.getConversationList?.();
  const issue = uiText("Claudian 会话列表结构不兼容，请核对版本并重新验证；接续任务已保留");
  if (!Array.isArray(list)) throw new Error(issue);
  return Array.from(list, (value: unknown) => {
    const conversation = asRecord(value);
    if (typeof conversation?.id !== 'string' || !conversation.id.trim()) throw new Error(issue);
    return { id: conversation.id, title: conversation.title, linkedContentPath: conversation.linkedContentPath };
  });
}

function createdConversationId(value: unknown): string | undefined {
  return asText(value) ?? asText(field(value, 'id'));
}

// Claudian does not publish a cross-plugin message API. Keep this tested-version
// adapter separate, capability checked, and fail closed until a local check passes.
export class ClaudianBridge {
  private queue:Promise<unknown>=Promise.resolve();
  private dispatches=0;
  private verified?:CompatibilityReceipt;
  constructor(private app:App,private verificationStore?:ClaudianVerificationStore){}
  async loadVerification(){
    this.verified=undefined;
    try {
      const result = compatibilitySchema.safeParse(await this.verificationStore?.load());
      if (result.success) this.verified = result.data;
    } catch {
      // An unreadable receipt leaves this version unverified.
    }
  }
  get status():string {
    const connection = this.checkAvailability();
    if ('issue' in connection) return connection.issue;
    const { version } = connection;
    return this.verified?.version===version?uiText("Claudian {0} 接续接口验证通过，已保存；可继续使用", version):uiText("Claudian {0} 接续可用（内置已验证版本）", version);
  }

  private registeredPlugin(): RegisteredClaudian | undefined {
    const app = this.app as App & { plugins?: { plugins?: { realclaudian?: RegisteredClaudian } } };
    return app.plugins?.plugins?.realclaudian;
  }

  private configuredPlugin(): { plugin: ConfiguredClaudian } | { issue: string } {
    const plugin = this.registeredPlugin();
    if (!plugin) return { issue: uiText("请启用 Claudian；材料仍可保存和阅读") };
    if (!plugin.settings) return { issue: uiText("Claudian 配置尚未加载，请检查 Claudian 连接设置；材料仍可保存和阅读") };
    if (typeof plugin.views?.activateView !== 'function' || typeof plugin.views.getView !== 'function') {
      return { issue: uiText("Claudian 接续接口不可用") };
    }
    return { plugin: plugin as ConfiguredClaudian };
  }

  private contractIssue(plugin: ConfiguredClaudian): string {
    const view = plugin.views.getView();
    const manager = view?.getTabManager?.(), host = view?.plugin;
    if (typeof view?.getTabManager !== 'function'
      || typeof view.appendToActiveInput !== 'function'
      || typeof view.focusActiveInput !== 'function'
      || typeof manager?.openConversation !== 'function'
      || typeof manager.getActiveTab !== 'function'
      || typeof host?.createConversation !== 'function'
      || typeof host.renameConversation !== 'function'
      || typeof host.getConversationSummary !== 'function'
      || typeof host.getConversationList !== 'function'
      || typeof host.getConversationSync !== 'function'
      || typeof host.conversationLifecycle?.isRunning !== 'function') {
      return uiText("Claudian 会话接续接口不兼容，请更新信息源工作台后重试；材料已保留");
    }
    const tab = manager.getActiveTab();
    if(!tab)return uiText("请先在 Claudian 中打开一个聊天页，再点击验证；无需发送消息");
    if(typeof tab.controllers?.drafts?.capture!=='function'||typeof tab.controllers?.inputController?.sendMessage!=='function'||!Array.isArray(tab.state?.messages)||typeof tab.state?.isStreaming!=='boolean')return uiText("Claudian 草稿保护或发送接口不兼容，请更新信息源工作台后重试");
    if(!isDraft(tab.controllers.drafts.capture()))return uiText("Claudian 草稿读取结果不兼容；未改动聊天内容");
    return '';
  }
  verify():Promise<string>{
    const result=this.queue.then(async()=>{
      const configured = this.configuredPlugin();
      if ('issue' in configured) throw Error(configured.issue);
      const { plugin } = configured;
      const version=plugin.manifest?.version;if(typeof version!=='string'||!version.trim()||version.length>100)throw Error(uiText("无法识别 Claudian 版本，请重新启用 Claudian 后验证"));
      const unchanged=()=>{if(this.registeredPlugin()!==plugin||plugin.manifest?.version!==version)throw Error(uiText("验证期间 Claudian 已更新或重载，请重新验证"));};
      // Opening the view may prepare its empty composer; never create a stored
      // conversation, alter a draft, or call the native send path as a probe.
      if(!plugin.views.getView()?.getTabManager?.()?.getActiveTab?.())await withTimeout(Promise.resolve(plugin.views.activateView()),10_000,uiText("Claudian 聊天页打开超时，请先手动打开 Claudian 后重新验证"));
      unchanged();
      const manager=plugin.views.getView()?.getTabManager?.();
      // A newly enabled/closed-all-tabs view may have no composer yet. Prepare
      // an empty native tab only; do not create a stored material conversation.
      if(!manager?.getActiveTab?.()&&typeof manager?.createTab==='function')await withTimeout(Promise.resolve(manager.createTab()),10_000,uiText("Claudian 空白聊天页准备超时，请先手动打开聊天页后重新验证"));
      unchanged();const issue=this.contractIssue(plugin);if(issue)throw Error(issue);
      const receipt:CompatibilityReceipt={adapter:1,version,verifiedAt:new Date().toISOString()};
      if(!this.verificationStore)throw Error(uiText("验证结果无法保存，请重新加载信息源工作台后重试"));
      await this.verificationStore.save(receipt);unchanged();this.verified=receipt;
      return this.status;
    });this.queue=result.catch(()=>{});return result;
  }
  available():string {
    const connection = this.checkAvailability();
    return 'issue' in connection ? connection.issue : '';
  }

  private checkAvailability(): { plugin: ConfiguredClaudian; version: string } | { issue: string } {
    const configured = this.configuredPlugin();
    if ('issue' in configured) return configured;
    const { plugin } = configured;
    const version = asText(plugin.manifest?.version);
    if (version === undefined || (version !== '2.3.17' && version !== this.verified?.version)) {
      return { issue: uiText("Claudian {0} 尚未验证接续接口；请到「连接与设置 → Claudian 接续」点击验证", version ?? uiText("未知版本")) };
    }
    try {
      const issue = plugin.views.getView() ? this.contractIssue(plugin) : '';
      if (issue) return { issue };
    } catch {
      return { issue: uiText("Claudian 接续接口检查失败，请在连接与设置中重新验证") };
    }
    return { plugin, version };
  }

  private requireConnection(): ConfiguredClaudian {
    const connection = this.checkAvailability();
    if ('issue' in connection) throw new Error(connection.issue);
    return connection.plugin;
  }
  hasRunningWork() {
    if(this.dispatches>0)return true;
    const plugin=this.registeredPlugin(), host=plugin?.chatHost ?? plugin?.views?.getView?.()?.plugin;
    if(!host?.getConversationList||!host.conversationLifecycle?.isRunning)return false;
    return conversationReferences(host).some(conversation=>asText(field(host.getConversationSync?.(conversation.id),'linkedContentPath'))?.includes('/知识接续/')&&host.conversationLifecycle!.isRunning(conversation.id));
  }
  open(pipeline:KnowledgePipeline,item:ReadingItem,queuedOnly=false,mode?:KnowledgeMode,target?:WikiTarget):Promise<string>{
    this.dispatches++;
    const result=this.queue.then(()=>this.openOne(pipeline,item,queuedOnly,mode,target)).finally(()=>{this.dispatches--;});this.queue=result.catch(()=>{});return result;
  }
  recover(pipeline:KnowledgePipeline,item:ReadingItem):Promise<string>{
    this.dispatches++;
    const result=this.queue.then(async()=>{
      const reason=this.available();if(reason)throw new Error(reason);
      const receipt=await pipeline.prepare(item);if(!receipt.conversationId)throw new Error(uiText("尚无会话可恢复"));
      const plugin = this.requireConnection();
      const lifecycle=plugin.chatHost?.conversationLifecycle??plugin.views.getView()?.plugin?.conversationLifecycle;
      if(lifecycle?.isRunning(receipt.conversationId))throw new Error(uiText('请等原 Claudian 会话结束后再恢复。'));
      const active=plugin.views.getView()?.getTabManager?.()?.getActiveTab?.();
      const last=active?.conversationId===receipt.conversationId?active?.state?.messages?.at(-1):null;
      const rejected = field(last, 'role') === 'assistant' && asList(field(last, 'contentBlocks')).some(block =>
        field(block, 'type') === 'text' && /^\s*\*\*Error:\*\*/.test(asText(field(block, 'content')) ?? ''));
      const missing=!plugin.chatHost?.getConversationSummary?.(receipt.conversationId);
      if(!receipt.recovery||rejected||missing){
        const selection = selectedModel(plugin);
        if(!selection||/flash/i.test(selection.model))throw new Error(uiText("请在 Claudian 中选择知识加工模型"));
        await plugin.views.activateView();const host=plugin.views.getView()?.plugin;
        if(this.registeredPlugin()!==plugin || !host || this.available())throw Error(uiText("Claudian 接续接口变化；接续笔记已保留"));
        const title=`${receipt.wikiLocation?uiText('Wiki 恢复'):'RAW 恢复'} · ${item.title}`;
        const orphan = conversationReferences(host).find(c => c.id !== receipt.conversationId && c.title === title
          && field(host.getConversationSync?.(c.id), 'linkedContentPath') === receipt.taskPath);
        const id = orphan?.id ?? createdConversationId(await host.createConversation({
          providerId: selection.providerId, selectedModel: selection.model, linkedContentPath: receipt.taskPath,
        }));
        if(!id)throw new Error(uiText("未创建恢复会话"));
        await host.renameConversation(id,title);await pipeline.bind(item,id,true);
      }
      return this.openOne(pipeline,item,false);
    }).finally(()=>{this.dispatches--;});this.queue=result.catch(()=>{});return result;
  }
  private async openOne(pipeline:KnowledgePipeline,item:ReadingItem,queuedOnly:boolean,mode?:KnowledgeMode,target?:WikiTarget):Promise<string>{
    const reason=this.available();if(reason)throw new Error(reason);
    let receipt=await pipeline.prepare(item,target);
    if(mode&&!queuedOnly)receipt=await pipeline.chooseMode(item,mode);
    const wikiFollowup=!!(receipt.submittedAt&&receipt.wikiRequestedAt&&!receipt.wikiSubmittedAt);
    if(queuedOnly&&!knowledgePending(receipt))return uiText("待处理已取消或已提交，没有发送");
    const plugin = this.requireConnection();
    const version = plugin.manifest?.version;
    const activate = async () => {
      await plugin.views.activateView();
      if (this.registeredPlugin() !== plugin || plugin.manifest?.version !== version || this.available()) {
        throw new Error(uiText("Claudian 已更新或重载，请重新打开材料；尚未发送指令"));
      }
    };
    const existingHost = plugin.chatHost ?? plugin.views.getView()?.plugin;
    if (!existingHost) await activate();
    // An automatic dequeue must wait while the user is composing or receiving
    // a reply in any chat. Explicit clicks may still switch to their material.
    if(queuedOnly){
      const active=plugin.views.getView()?.getTabManager?.()?.getActiveTab?.();
      const draft=active?.controllers?.drafts?.capture?.();
      if(active && (active.state?.isStreaming || !isDraft(draft) || draft.content.trim() || draft.images.length))return uiText("仍在排队；当前聊天结束且草稿发送后再处理");
    }
    const summaryHost = existingHost ?? plugin.views.getView()?.plugin;
    const otherRawRunning = conversationReferences(summaryHost).some(conversation =>
      conversation.id !== receipt.conversationId
      && asText(field(summaryHost?.getConversationSync?.(conversation.id), 'linkedContentPath'))?.includes('/知识接续/')
      && summaryHost?.conversationLifecycle?.isRunning?.(conversation.id));
    const ownRunning=receipt.conversationId&&summaryHost?.conversationLifecycle?.isRunning?.(receipt.conversationId);
    if((otherRawRunning||wikiFollowup&&ownRunning)&&(!receipt.submittedAt||wikiFollowup)){if(!receipt.submittedAt&&!receipt.queuedAt)await pipeline.markQueued(item);return uiText("已加入知识接续队列；当前 RAW 任务结束后自动交给 Claudian");}
    if (existingHost) await activate();
    const view=plugin.views.getView(),manager=view?.getTabManager?.(),host=view?.plugin;
    if(typeof manager?.openConversation!=='function'||typeof host?.createConversation!=='function'||typeof view?.appendToActiveInput!=='function')throw new Error(uiText("Claudian 接续接口变化；接续笔记已保留"));
    let conversationId=receipt.conversationId;
    if(conversationId && !host.getConversationSummary(conversationId))throw new Error(uiText("原 Claudian 会话已删除；请从接续笔记按来源编号恢复，已有 RAW 不会重新登记"));
    if(!conversationId){
      // A prior create may have succeeded before the workbench binding save failed.
      const orphan = conversationReferences(host).find(conversation =>
        (field(host.getConversationSync?.(conversation.id), 'linkedContentPath') ?? conversation.linkedContentPath) === receipt.taskPath);
      if(orphan?.id)conversationId=orphan.id;
    }
    if(!conversationId){
      const selection = selectedModel(plugin);
      if(!selection)throw new Error(uiText("请先在 Claudian 中选择知识加工模型"));
      if(/flash/i.test(selection.model))throw new Error(uiText("请在 Claudian 中选择用于 RAW 的模型；当前 Flash 不用于知识加工"));
      conversationId = createdConversationId(await host.createConversation({
        providerId: selection.providerId, selectedModel: selection.model, linkedContentPath: receipt.taskPath,
      }));
      if(!conversationId)throw new Error(uiText("Claudian 未返回有效会话编号"));
      await host.renameConversation(conversationId,`${receipt.wikiLocation?'Wiki':'RAW'} · ${item.title}`);
    }
    if(receipt.conversationId!==conversationId){
      // Save the identity before loading/dispatch; subsequent clicks reuse it.
      receipt=await pipeline.bind(item,conversationId);
    }
    if(manager.getActiveTab()?.conversationId!==conversationId)await manager.openConversation(conversationId);
    const tab=manager.getActiveTab();if(tab?.conversationId!==conversationId)throw new Error(uiText("Claudian 当前页未切到材料会话；没有发送指令"));
    if((receipt.submittedAt || tab.state?.messages?.length)&&!wikiFollowup){view.focusActiveInput();return receipt.wikiSubmittedAt?uiText("已回到此材料的 Claudian 会话，查看 Wiki 加工结果；没有重复发送"):uiText("已回到此材料的 Claudian 会话，可以继续讨论；没有重复发送");}
    const targetId = conversationId, messageCount = tab.state?.messages?.length;
    const sendController = (intentSaved: boolean) => {
      const blocked = (message: string) => new Error(intentSaved ? uiText("{0}。提交意图已保存，请在材料会话中手动核对", message) : message);
      if (this.registeredPlugin() !== plugin || plugin.manifest?.version !== version || plugin.views.getView() !== view
        || view.getTabManager() !== manager || manager.getActiveTab() !== tab || tab.conversationId !== targetId) {
        throw blocked(uiText("Claudian 聊天页已切换或重载；没有发送指令"));
      }
      const input = tab.controllers?.inputController;
      if (tab.state?.isStreaming !== false || !Array.isArray(tab.state.messages)
        || tab.state.messages.length !== messageCount || typeof input?.sendMessage !== 'function') {
        throw blocked(uiText("Claudian 当前无法接收任务；接续材料已保留"));
      }
      const selection = asRecord(host.getConversationSync?.(targetId));
      if (/flash/i.test(asText(selection?.selectedModel) ?? asText(selection?.model) ?? '')) throw blocked(uiText("此材料会话选择了 Flash；请在 Claudian 中改用知识加工模型，任务尚未发送"));
      if (typeof tab.controllers?.drafts?.capture !== 'function') throw blocked(uiText("Claudian 草稿保护接口不可用，请重新验证；尚未发送指令"));
      if (tab.controllers.sideChatController?.destination === 'side') throw blocked(uiText("请先切回 Claudian 主聊天再接续；侧聊草稿已保留"));
      const draft = tab.controllers.drafts.capture();
      if (!isDraft(draft)) throw blocked(uiText("Claudian 草稿读取结果不兼容，请重新验证；尚未发送指令"));
      if (draft.content.trim() || draft.images.length) throw blocked(uiText("此材料会话中已有未发送草稿，已保留；请在 Claudian 中发送或继续编辑"));
      return input;
    };
    sendController(false);
    // Intent is durable before the native send. Unknown admission is never retried.
    receipt=wikiFollowup?await pipeline.markWikiSubmitted(item):await pipeline.markSubmitted(item,queuedOnly);
    const input = sendController(true);
    const language = readerLanguage();
    const message = receipt.wikiLocation
      ? this.portablePrompt(receipt, wikiFollowup, language)
      : wikiFollowup ? this.directWikiPrompt(receipt,true) : receipt.recovery
      ? `这是用户明确选择的跨会话恢复。读取 [[${receipt.taskPath}]] 中的指定材料身份，核对 ${receipt.sourceId} 最新同 run 的来源档案、Wiki 和讨论回执，恢复已有讨论上下文并简短告知当前阶段。只读这些指定文件，不修改任何业务文件或事件，不重新摄入、新建 run、编译或归纳；不访问其他 Vault、Rocker、Inbox、fanOS或个人记忆。等待用户下一条讨论或具体写入指令。`
      : this.prompt(receipt);
    if (!view.appendToActiveInput(message + '\n\n' + readerWriting(language))) throw new Error(uiText("Claudian 未接收接续指令；提交结果待核对，不自动重发"));
    void Promise.resolve(input.sendMessage()).catch(()=>{});
    if(receipt.wikiLocation&&!receipt.wikiSubmittedAt)return uiText('任务已交到 Claudian，可在此继续讨论或查看实际知识库产物。');
    return receipt.wikiSubmittedAt?uiText("已交给 Claudian 直接归纳 Wiki，无需讨论；完成状态以实际文件和回执为准"):uiText("任务已交到 Claudian；加工进度以 RAW 回执为准，可在此继续讨论");
  }
  private portablePrompt(receipt: KnowledgeReceipt, wikiFollowup: boolean, language: 'en' | 'zh') {
    const direct = wikiFollowup || receipt.mode === 'direct-wiki' && !receipt.recovery;
    if (language === 'en') {
      const request = direct ? 'Write the Wiki files listed in the task and verify them.'
        : receipt.recovery ? 'Read the task and existing files for this version to restore context. Preserve the files and wait for my next instruction.'
        : 'Show me a reading draft and wait for my approval before saving.';
      return `Read [[${receipt.taskPath}|Knowledge handoff]]. Work only on the version named in the task. ${request} Reply in English.`;
    }
    const request = direct ? '我已明确要求直接归纳，请保存到任务列明的知识库路径并完成核验。'
      : receipt.recovery ? '本轮仅从任务和已存在的同版本产物恢复上下文。保留现有文件，等待我下一条指令。'
      : '先给我阅读底稿，等我明确同意后再保存。';
    return `读取 [[${receipt.taskPath}|知识接续任务]]，只处理任务点名的版本。${request}`;
  }
  private directWikiPrompt(receipt:KnowledgeReceipt,followup=false){
    if(receipt.delivery==='reader-agent-v1')return [
      '请直接完成这篇材料的 Wiki 加工。先打开 [['+receipt.taskPath+']]，核对来源 '+receipt.sourceId+'、材料版本 '+receipt.version+'。',
      '给读者写一篇能独立读懂的文章：开头写清作者最值得记住的判断，沿原文重建推理，把最能说明问题的例子、数字或原话放在论点旁边。只在影响理解时提材料缺口。保留作者和读者各自的声音。',
      '给 Agent 写可复查的来源档案：按任务中的结构记下论点、逐字引文、原文定位、主题路径，以及对已有知识的具体补充或修正。把最合适的已有主题页连回两份产物，并更新索引和日志。',
      '使用当前 Vault 的 07_Claudian Settings/skills-source/fanos-raw/SKILL.md 和 08_LLM Wiki/AGENTS.md。读取任务点名的来源文件及相关主题，外部语料只读。个人记忆、Rocker、其他 Vault 和 fanOS 不在本次范围。',
      (followup?'接续已有 run。':'复用本来源当前 run，首次摄入按正式协议登记。')+'此次直接归纳已获授权，按协议记录 discussion/skipped 和实际 finalize 产物，交付读者稿与 Agent 档案各自的链接。遇到已修改文件保留原文并报告。',
    ].join('\n\n');
    return `用户已明确点击“直接写入 Wiki（不讨论）”，授权本次指定材料在 08_LLM Wiki 内完成客观归纳与 finalize，无需等待讨论或再次确认。这一明确选择优先于接续笔记中的默认等待讨论。读取 [[${receipt.taskPath}|知识接续任务]]，先核对 ${receipt.sourceId}、材料身份 ${receipt.id} 和版本 ${receipt.version}，照接续任务的 Reader edition and Wiki integration 交付读者文章和带引文的 Agent 档案。外部归档只读清单中点名的文件，RAW 登记清单本身。按本库 fanos-raw 校验原件、来源引用与已有产物，${followup?'继续已有同一 run，不重新摄入或新建 run':'已有来源复用或恢复，不重复摄入'}。优先补充已有主题页，保留用户修改、争议、覆盖缺口及原文引用，区分作者观点、已验证事实和待验证内容。仅依据指定材料和已核验来源整理，不结合阅读批注或聊天中的个人想法，不把任何分析编造成“帆确认”。按正式协议追加 discussion/skipped 并保留已有讨论事件历史，记录实际 finalize/completed、finalized 回执；如有版本或产物冲突，停止并报告，不覆盖、不擅自重编译。同步同一 run 的来源档案与主题地图状态，实际文件和回执完成后再报告 Wiki 已归纳。写入仅限当前 Vault 指定材料和 08_LLM Wiki，不写 fanOS、Inbox、个人记忆或根规则，不访问其他 Vault 或 Rocker。`;}
  private prompt(receipt:KnowledgeReceipt){if(receipt.mode==='direct-wiki')return this.directWikiPrompt(receipt);return `请读取 [[${receipt.taskPath}|知识接续任务]]，按其中范围用本库的 fanos-raw 处理指定材料。先查看 ${receipt.sourceId} 的已有状态，复用或恢复，不重复摄入。默认完成讨论底稿并等待我的交流，不写 fanOS。外部只读接续任务点名的语料文件，依任务交付读者稿和 Agent 档案。写入仅限当前 Vault，禁止访问其他 Vault 或 Rocker。若后续明确授权具体 fanOS 目标，先展示预览，实际写入与回填后在 08_LLM Wiki/logs/promotions/<本run编号>.json 保存核验回执，格式 {"schema":1,"sourceId":"<来源编号>","runId":"<本run编号>","authorization":"<明确目标授权原文>","targets":[{"path":"<笔记完整相对路径>","hash":"<写入后SHA-256>","role":"note"},{"path":"<看板完整相对路径>","hash":"<写入后SHA-256>","role":"board"}]}。目标限已获授权的01_帆OS非Rocker Markdown文件，笔记回链来源档案及Wiki，看板回链笔记；不因核验回执扩大写入权限。`;}
}
