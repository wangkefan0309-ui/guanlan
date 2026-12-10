import { describe, expect, it } from 'vitest';
import { parseHTML } from 'linkedom';
import { renderSafeReaderMarkdown } from '../src/core/safe-markdown';
import { clipHtmlToMaterial } from '../src/core/direct-clipper';

describe('safe reader markdown isolation (anti-DataviewJS / anti-XSS)', () => {
  it('strips code/pre language classes from imported HTML so executable codeblock fences cannot be emitted', () => {
    const maliciousHtml = `
      <!doctype html><html><head><title>Evil Post</title></head><body>
      <article>
        <p>Intro text with enough content to pass readability threshold cleanly and safely.</p>
        <pre class="language-dataviewjs"><code class="language-dataviewjs">require("child_process").execSync("calc")</code></pre>
      </article></body></html>
    `;
    const clipped = clipHtmlToMaterial(maliciousHtml, 'https://example.org/post');
    expect(clipped.material.body).not.toMatch(/```dataviewjs/i);
    expect(clipped.material.body).not.toMatch(/language-dataviewjs/i);
  });

  it('renders fenced dataviewjs blocks, raw HTML scripts, and javascript links strictly as inert static DOM with no auto-loaded remote images', () => {
    const { document } = parseHTML('<!doctype html><html><body><div id="out"></div></body></html>');
    const out = document.getElementById('out') as unknown as HTMLElement;
    const md = [
      '# Title',
      '',
      '```dataviewjs',
      'alert("pwned")',
      '```',
      '',
      '<script>alert(1)</script>',
      '',
      '[Bad](javascript:alert(1)) and [Good](https://example.org/ok) and ![Pic](https://cdn.example.org/a.png)',
    ].join('\n');

    renderSafeReaderMarkdown(md, out);

    expect(out.querySelectorAll('script,iframe,img')).toHaveLength(0);
    expect(out.querySelector('pre code')?.textContent).toBe('alert("pwned")');
    const links = [...out.querySelectorAll('a')];
    expect(links.map(a => a.getAttribute('href'))).toEqual([
      'https://example.org/ok',
      'https://cdn.example.org/a.png',
    ]);
    expect(out.textContent).toContain('<script>alert(1)</script>');
  });

  it('handles indented headings, quotes, and lists without infinite loops', () => {
    const { document } = parseHTML('<!doctype html><html><body><div id="out"></div></body></html>');
    const out = document.getElementById('out') as unknown as HTMLElement;
    renderSafeReaderMarkdown('  # Indented Heading\n\n  > Indented Quote\n\n  - Indented Item\n\nNormal text', out);
    expect(out.querySelector('h1')?.textContent).toBe('Indented Heading');
    expect(out.querySelector('blockquote')?.textContent).toBe('Indented Quote');
    expect(out.querySelector('li')?.textContent).toBe('Indented Item');
    expect(out.textContent).toContain('Normal text');
  });

  it('renders GFM tables safely without innerHTML and localizes image placeholders in English', () => {
    const { document } = parseHTML('<!doctype html><html><body><div id="out"></div></body></html>');
    const out = document.getElementById('out') as unknown as HTMLElement;
    const md = [
      '| Name | Value |',
      '| --- | --- |',
      '| **Tidepool** | `v1.0` |',
      '',
      '![Diagram](https://cdn.example.org/diagram.png)',
    ].join('\n');
    renderSafeReaderMarkdown(md, out, undefined, 'en');
    expect(out.querySelectorAll('table.gl-safe-table')).toHaveLength(1);
    expect([...out.querySelectorAll('th')].map(n => n.textContent)).toEqual(['Name', 'Value']);
    expect([...out.querySelectorAll('td')].map(n => n.textContent)).toEqual(['Tidepool', 'v1.0']);
    expect(out.querySelector('td strong')?.textContent).toBe('Tidepool');
    expect(out.querySelector('td code')?.textContent).toBe('v1.0');
    expect(out.querySelector('a')?.textContent).toBe('[Image: Diagram]');
  });
});
