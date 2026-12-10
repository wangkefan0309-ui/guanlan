import { defineConfig } from 'eslint/config';
import obsidianmd from 'eslint-plugin-obsidianmd';

// Keep the release gate on Obsidian's review rules and DOM safety checks.
const releaseRules = new Set([
  'obsidianmd/commands/no-command-in-command-id',
  'obsidianmd/commands/no-command-in-command-name',
  'obsidianmd/commands/no-default-hotkeys',
  'obsidianmd/commands/no-plugin-id-in-command-id',
  'obsidianmd/commands/no-plugin-name-in-command-name',
  'obsidianmd/detach-leaves',
  'obsidianmd/hardcoded-config-path',
  'obsidianmd/no-forbidden-elements',
  'obsidianmd/no-static-styles-assignment',
  'obsidianmd/no-unsupported-api',
  'obsidianmd/prefer-file-manager-trash-file',
  'obsidianmd/settings-tab/no-manual-html-headings',
  'obsidianmd/settings-tab/no-problematic-settings-headings',
  'obsidianmd/validate-manifest',
  'no-eval',
  'no-implied-eval',
  'no-unsanitized/method',
  'no-unsanitized/property',
]);

export default defineConfig([
  ...obsidianmd.configs.recommended.map(config => config.rules ? {
    ...config,
    rules: Object.fromEntries(Object.entries(config.rules).filter(([rule]) => releaseRules.has(rule))),
  } : config),
  {
    files: ['src/**/*.ts'],
    languageOptions: {
      parserOptions: { projectService: true },
    },
  },
  {
    files: ['src/{core,plugin,ui}/**/*.ts'],
    rules: {
      'no-restricted-syntax': ['error', {
        selector: ':matches(MemberExpression[property.name=/^(innerHTML|outerHTML|insertAdjacentHTML)$/], MemberExpression[property.value=/^(innerHTML|outerHTML|insertAdjacentHTML)$/])',
        message: 'Build or read DOM content through nodes and text APIs.',
      }, {
        selector: ':matches(CallExpression[callee.name="setInterval"], CallExpression[callee.property.name="setInterval"]):not(CallExpression[callee.property.name="registerInterval"] > CallExpression)',
        message: 'Register interval timers with the owning Obsidian component.',
      }],
    },
  },
]);
