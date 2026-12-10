import type { ReadingItem } from './model';

export type MaterialKey = {
  id: string;
  version: string;
};

export type FullTextEvidence = {
  finalUrl: string;
  quality: 'public-article' | 'incomplete';
};

export type MaterialSummaryRef = Omit<ReadingItem, 'body'> & {
  bodyLength: number;
  bodyPath?: string;
  excerpt: string;
};

export type FullTextResult =
  | { status: 'updated' | 'already-full'; item: MaterialSummaryRef }
  | { status: 'incomplete' | 'stale' | 'unavailable' | 'error'; message: string };

export type LlmProtocol = 'openai-chat' | 'anthropic-messages' | 'gemini-content';

export interface LlmRequestOptions {
  maxOutputTokens?: number;
  expectJson?: boolean;
}

export interface MenuAction {
  label: string;
  icon?: string;
  disabled?: boolean;
  checked?: boolean;
  separatorBefore?: boolean;
  run(): void;
}

export interface WorkbenchNativeActions {
  setIcon(el: HTMLElement, icon: string): void;
  showMenu(event: MouseEvent, actions: readonly MenuAction[]): void;
  openHelpModal(): void;
  openQuickClipModal?(): void;
}

export type WorkbenchCommand = 'sync' | 'clip' | 'discover' | 'fullscreen';

export interface WorkbenchV2Controller {
  runCommand(command: WorkbenchCommand): Promise<void>;
}
