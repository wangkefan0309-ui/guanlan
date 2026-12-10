import { describe, expect, it, vi } from 'vitest';
import type { HttpTransport } from '../src/core/direct-fetch';
import { hash, type FileStore } from '../src/core/model';
import {
  buildYtDlpArgs, extractYoutubeVideoId, fetchYoutubeSubtitlesDirect, formatTimestamp,
  groupTranscriptParagraphs, parseSubtitleText, TranscriptStore, type StoredTranscript,
} from '../src/core/youtube-subtitles';

const videoId = 'dQw4w9WgXcQ';
const watch = 'https://www.youtube.com/watch?v=' + videoId;
const captionUrl = 'https://www.youtube.com/api/timedtext?v=' + videoId;
const materialId = '1'.repeat(64);
const version = 'a'.repeat(64);
const timestamp = '2026-12-04T07:00:00.000Z';
const options = { materialId, now: () => timestamp };

const cue = { startMs: 1_250, endMs: 3_250, text: '字幕 & café 🚀' };
const json3 = JSON.stringify({
  events: [{
    tStartMs: cue.startMs, dDurationMs: 2_000,
    segs: [{ utf8: '字幕 &amp; ' }, { utf8: 'caf&eacute; &#x1F680;' }],
  }],
});

function track(languageCode: string, kind?: string) {
  return { baseUrl: captionUrl + '&lang=' + languageCode, languageCode, kind };
}

function player(tracks: unknown[] = [], status = 'OK') {
  return {
    videoDetails: { videoId, title: 'What if the title contains } or "{x}"?' },
    playabilityStatus: { status },
    captions: { playerCaptionsTracklistRenderer: { captionTracks: tracks } },
  };
}

function watchPage(payload: unknown) {
  return '<script>window["ytInitialPlayerResponse"] = ' + JSON.stringify(payload) + ';</script>';
}

const respond = (url: string, text: string, status = 200, headers: Record<string, string> = {}) => ({
  url, status, headers, text,
});

describe('YouTube video helpers', () => {
  it('recognizes plain IDs and supported video URLs without trusting lookalike hosts', () => {
    for (const url of [
      ' ' + videoId + ' ', watch + '&t=3', 'https://youtu.be/' + videoId + '?si=x',
      'https://m.youtube.com/shorts/' + videoId + '/', 'https://youtube.com/live/' + videoId,
      'https://www.youtube-nocookie.com/embed/' + videoId,
    ]) expect(extractYoutubeVideoId(url)).toBe(videoId);
    for (const url of [
      'https://youtube.com.evil.example/watch?v=' + videoId,
      'https://evil.example@youtube.com/watch?v=' + videoId,
      'https://youtube.com:9000/watch?v=' + videoId,
      'https://youtu.be/' + videoId + '/extra',
      'https://youtube.com/watch?v=invalid',
      'https://youtube.com/channel/' + videoId,
    ]) expect(extractYoutubeVideoId(url)).toBeNull();
  });

  it('formats elapsed video time including hours', () => {
    expect([0, 999, 65_999, 3_601_999, -3, NaN].map(formatTimestamp))
      .toEqual(['00:00', '00:00', '01:05', '01:00:01', '00:00', '00:00']);
  });

  it('builds subtitle-only argv with literal paths and rejects unsafe IDs and selectors', () => {
    const output = 'C:\\Reader temp\\name & $(text)';
    const args = buildYtDlpArgs(videoId, output, ['zh-Hans', 'en']);
    expect(args).toEqual([
      '--ignore-config', '--no-plugin-dirs', '--no-playlist', '--skip-download', '--write-subs', '--write-auto-subs',
      '--sub-langs', 'zh-Hans(?:-[A-Za-z0-9]+)*,en(?:-[A-Za-z0-9]+)*', '--sub-format', 'vtt/srt/json3/best',
      '--paths=home:' + output, '--output', '%(id)s.%(ext)s', '--', watch,
    ]);
    expect(() => buildYtDlpArgs(videoId + '&command', output)).toThrow();
    expect(() => buildYtDlpArgs(videoId, output + '\0')).toThrow();
    expect(() => buildYtDlpArgs(videoId, output, ['en,all'])).toThrow();
    expect(buildYtDlpArgs(videoId, output)).toContain('zh(?:-[A-Za-z0-9]+)*,en(?:-[A-Za-z0-9]+)*');
  });
});

describe('subtitle parsers', () => {
  it('parses SRT with CRLF, formatting and UTF-8 BOM', () => {
    const raw = '\uFEFF1\r\n00:00:01,250 --> 00:00:03,250\r\n<i>字幕</i> &amp; caf&eacute; &#128640;\r\n';
    expect(parseSubtitleText(raw)).toEqual([cue]);
  });

  it('parses VTT cue IDs and settings while dropping metadata and inline timestamps', () => {
    const raw = [
      'WEBVTT\nKind: captions\nLanguage: en',
      'NOTE ignored\n00:01.250 --> 00:03.250\nA',
      'STYLE\n::cue { color: red }',
      'cue-id\n00:01.250 --> 00:03.250 align:start position:0%\n<v Narrator>字幕<00:01.700> &amp; café &#x1f680;</v>',
    ].join('\n\n');
    expect(parseSubtitleText(raw)).toEqual([cue]);
  });

  it('parses legacy timedtext seconds and current millisecond XML with entity decoding', () => {
    const legacy = '<?xml version="1.0"?><transcript><text start="1.25" dur="2">字幕 &amp; café &#x1F680;</text></transcript>';
    const srv3 = "<timedtext format='3'><body><p t='0'/><p d='2000' t='1250'><s>字幕</s><s> &amp; caf&eacute; 🚀</s></p></body></timedtext>";
    expect(parseSubtitleText(legacy)).toEqual([cue]);
    expect(parseSubtitleText(srv3)).toEqual([cue]);
    expect(parseSubtitleText('<transcript><text start="1" dur="2">A &amp;lt;<br/>B</text></transcript>'))
      .toEqual([{ startMs: 1000, endMs: 3000, text: 'A &lt;\nB' }]);
    expect(parseSubtitleText('<!DOCTYPE transcript SYSTEM "https://example.com/a"><transcript/>')).toEqual([]);
  });

  it('parses JSON3 segments and skips metadata and invalid timing', () => {
    expect(parseSubtitleText(json3)).toEqual([cue]);
    expect(parseSubtitleText('{"events":[{"tStartMs":0,"dDurationMs":5}, {"tStartMs":3,"dDurationMs":0,"segs":[{"utf8":"bad"}]}]}')).toEqual([]);
    expect(parseSubtitleText('{"events":')).toEqual([]);
    expect(parseSubtitleText('not a subtitle')).toEqual([]);
    expect(parseSubtitleText('WEBVTT\n\n61:02.000 --> 61:03.000\ninvalid time')).toEqual([]);
  });

  it('deduplicates overlapping identical cues while preserving distinct speech and later repetitions', () => {
    const raw = [
      '00:04.000 --> 00:05.000\nRepeat',
      '00:00.000 --> 00:02.000\nRepeat',
      '00:00.000 --> 00:02.000\nRepeat',
      '00:01.000 --> 00:03.000\nRepeat',
      '00:01.000 --> 00:03.000\nAnother speaker',
    ].join('\n\n');
    expect(parseSubtitleText(raw)).toEqual([
      { startMs: 0, endMs: 3000, text: 'Repeat' },
      { startMs: 1000, endMs: 3000, text: 'Another speaker' },
      { startMs: 4000, endMs: 5000, text: 'Repeat' },
    ]);
  });

  it('groups by gap and length without losing timing or reordering the input', () => {
    const first = { startMs: 0, endMs: 2_000, text: 'one' };
    const second = { startMs: 500, endMs: 1_000, text: 'two' };
    const third = { startMs: 2_400, endMs: 3_000, text: 'three' };
    const fourth = { startMs: 4_000, endMs: 4_100, text: 'four' };
    const input = [fourth, second, first, third];
    expect(groupTranscriptParagraphs(input, 400, 14)).toEqual([
      { startMs: 0, endMs: 3_000, text: 'one two three', cues: [first, second, third] },
      { ...fourth, cues: [fourth] },
    ]);
    expect(groupTranscriptParagraphs(input, 400, 6)).toHaveLength(4);
    expect(input[0]).toBe(fourth);
    expect(groupTranscriptParagraphs([])).toEqual([]);
  });
});

describe('direct subtitle fetching', () => {
  it('selects preferred manual captions and builds a material-bound transcript', async () => {
    const transport = vi.fn<HttpTransport>(async ({ url }) => respond(url, url === watch
      ? watchPage(player([track('ko'), track('zh', 'asr'), track('en'), track('zh-Hans')]))
      : json3));
    expect(await fetchYoutubeSubtitlesDirect(videoId, transport, options)).toEqual({
      ok: true, transcript: {
        schema: 1, materialId, videoId, language: 'zh-Hans', source: 'direct-innertube',
        isAutoGenerated: false, fetchedAt: timestamp, cues: [cue],
      },
    });
    expect(transport).toHaveBeenCalledTimes(2);
    expect(transport).toHaveBeenLastCalledWith(expect.objectContaining({ url: captionUrl + '&lang=zh-Hans&fmt=json3' }));
  });

  it('honors language preferences and can fall back to ASR if a manual track is empty', async () => {
    const transport = vi.fn<HttpTransport>(async ({ url }) => respond(url, url === watch
      ? JSON.stringify(player([track('zh'), track('en-GB'), track('en', 'asr')]))
      : url.includes('en-GB') ? '' : json3));
    expect(await fetchYoutubeSubtitlesDirect(videoId, transport, { preferredLangs: ['en'] })).toMatchObject({
      ok: true, transcript: { materialId: await hash(watch), language: 'en', isAutoGenerated: true },
    });
    expect(transport.mock.calls.map(([request]) => request.url)).toEqual([
      watch, captionUrl + '&lang=en-GB&fmt=json3', captionUrl + '&lang=en&fmt=json3',
    ]);
  });

  it('returns structured failures for invalid IDs, login walls, absent captions and malformed responses', async () => {
    const transport = vi.fn<HttpTransport>();
    await expect(fetchYoutubeSubtitlesDirect('invalid', transport)).resolves.toMatchObject({ ok: false, failureCode: 'invalid_video' });
    expect(transport).not.toHaveBeenCalled();
    for (const [body, failureCode] of [
      [watchPage(player([], 'LOGIN_REQUIRED')), 'restricted'],
      [watchPage(player([], 'AGE_CHECK_REQUIRED')), 'restricted'],
      [watchPage(player()), 'no_captions'],
      ['<title>Confirm your age</title>', 'restricted'],
      ['<script>ytInitialPlayerResponse = {"unterminated":</script>', 'parse'],
      [watchPage({ ...player([track('zh')]), videoDetails: { videoId: 'other_video' } }), 'parse'],
    ] as const) {
      transport.mockImplementationOnce(async ({ url }) => respond(url, body));
      await expect(fetchYoutubeSubtitlesDirect(videoId, transport)).resolves.toMatchObject({
        ok: false, failureCode, userMessage: expect.any(String),
      });
    }
    expect(transport).toHaveBeenCalledTimes(6);
  });

  it('preserves rate limit and network failure codes and handles empty caption bodies', async () => {
    const transport = vi.fn<HttpTransport>()
      .mockRejectedValueOnce(new Error('network broke'))
      .mockImplementationOnce(async ({ url }) => respond(url, 'limit', 429))
      .mockImplementationOnce(async ({ url }) => respond(url, 'forbidden', 403))
      .mockImplementationOnce(async ({ url }) => respond(url, watchPage(player([track('zh')])), 200))
      .mockImplementationOnce(async ({ url }) => respond(url, ''));
    for (const failureCode of ['network', 'rate_limit', 'restricted', 'no_captions']) {
      await expect(fetchYoutubeSubtitlesDirect(videoId, transport)).resolves.toMatchObject({ ok: false, failureCode });
    }
  });

  it('rejects unexpected caption hosts, video IDs and redirects before contacting them', async () => {
    const transport = vi.fn<HttpTransport>(async ({ url }) => respond(url, url === watch
      ? watchPage(player([
        { ...track('zh'), baseUrl: 'http://127.0.0.1/api/timedtext?v=' + videoId },
        { ...track('en'), baseUrl: captionUrl.replace(videoId, 'other_video') },
        track('de'),
      ]))
      : '', url === watch ? 200 : 302, { location: 'https://unrelated.example/api/timedtext?v=' + videoId }));
    await expect(fetchYoutubeSubtitlesDirect(videoId, transport)).resolves.toMatchObject({ ok: false, failureCode: 'parse' });
    expect(transport.mock.calls.map(([request]) => request.url)).toEqual([watch, captionUrl + '&lang=de&fmt=json3']);
  });

  it('allows explicit loopback caption fixtures on the timedtext path and surfaces consent redirects', async () => {
    const local = 'http://127.0.0.1:3000/api/timedtext?v=' + videoId;
    const transport = vi.fn<HttpTransport>(async ({ url }) => respond(url, url === watch
      ? watchPage(player([{ ...track('zh'), baseUrl: local }]))
      : json3));
    await expect(fetchYoutubeSubtitlesDirect(videoId, transport, { allowLocalhost: true })).resolves.toMatchObject({ ok: true });
    expect(transport).toHaveBeenLastCalledWith(expect.objectContaining({ url: local + '&fmt=json3', allowLocalhost: true }));
    transport.mockClear();
    transport.mockImplementation(async ({ url }) => respond(url, '', 302, { location: 'https://consent.youtube.com/' }));
    await expect(fetchYoutubeSubtitlesDirect(videoId, transport)).resolves.toMatchObject({ ok: false, failureCode: 'restricted' });
    expect(transport).toHaveBeenCalledTimes(1);
  });
});

describe('TranscriptStore', () => {
  const root = 'Guanlan';
  const path = root + '/_工作台/transcripts/' + materialId + '-' + version + '.json';
  const transcript: StoredTranscript = {
    schema: 1, materialId, videoId, language: 'en', source: 'manual-upload', isAutoGenerated: false,
    fetchedAt: timestamp, cues: [cue],
  };

  function storeFixture() {
    const data = new Map<string, string>();
    const files = {
      read: vi.fn(async (path: string) => data.get(path) ?? null),
      write: vi.fn(async (path: string, contents: string, expected?: string | null) => {
        if ((data.get(path) ?? null) !== expected) throw new Error('concurrent edit');
        data.set(path, contents);
      }),
      readBinary: vi.fn(),
      writeBinary: vi.fn(),
    } satisfies FileStore;
    return { store: new TranscriptStore(files, root), files, data };
  }

  it('stores transcripts by body version with compare-and-swap writes and idempotent saves', async () => {
    const { store, files, data } = storeFixture();
    expect(await store.read(materialId, version)).toBeNull();
    await store.save(materialId, version, transcript);
    expect(files.write).toHaveBeenLastCalledWith(path, data.get(path), null);
    await store.save(materialId, version, transcript);
    expect(files.write).toHaveBeenCalledTimes(1);
    const expected = data.get(path);
    const updated: StoredTranscript = { ...transcript, language: 'zh', source: 'yt-dlp' };
    await store.save(materialId, version, updated);
    expect(files.write).toHaveBeenLastCalledWith(path, data.get(path), expected);
    expect(await store.read(materialId, version)).toEqual(updated);
    expect(await store.read(materialId, 'b'.repeat(64))).toBeNull();
  });

  it('validates paths, stored identity and cues before updating any file', async () => {
    const { store, files, data } = storeFixture();
    expect(() => new TranscriptStore(files, '../outside')).toThrow();
    await expect(store.read(materialId + '/..', version)).rejects.toThrow();
    await expect(store.save(materialId, version + '\n', transcript)).rejects.toThrow();
    expect(files.read).not.toHaveBeenCalled();
    await expect(store.save(materialId, version, { ...transcript, materialId: version })).rejects.toThrow();
    await expect(store.save(materialId, version, { ...transcript, cues: [{ ...cue, endMs: 0 }] })).rejects.toThrow();
    data.set(path, 'invalid data');
    await expect(store.read(materialId, version)).rejects.toThrow();
    await expect(store.save(materialId, version, transcript)).rejects.toThrow();
    expect(files.write).not.toHaveBeenCalled();
    expect(data.get(path)).toBe('invalid data');
  });

  it('protects existing manual transcripts when automatic save uses onlyIfEmpty or expectedFetchedAt (P0-4)', async () => {
    const { store, files } = storeFixture();
    const initial: StoredTranscript = { ...transcript, source: 'direct-innertube', fetchedAt: '2026-12-04T08:00:00.000Z' };
    await store.save(materialId, version, initial);
    // User imports manual transcript while an automatic refetch is already in flight
    const manual: StoredTranscript = { ...transcript, source: 'manual-upload', fetchedAt: '2026-12-04T08:01:00.000Z' };
    await store.save(materialId, version, manual);
    const lateDirect: StoredTranscript = {
      ...transcript,
      source: 'direct-innertube',
      language: 'en',
      fetchedAt: '2026-12-04T08:02:00.000Z',
      cues: [{ startMs: 0, endMs: 1000, text: 'Stale direct caption' }],
    };
    expect(await store.save(materialId, version, lateDirect, { onlyIfEmpty: true })).toBe(false);
    expect(await store.save(materialId, version, lateDirect, { expectedFetchedAt: initial.fetchedAt })).toBe(false);
    expect(files.write).toHaveBeenCalledTimes(2);
    expect(await store.read(materialId, version)).toEqual(manual);

    // P2-1: Even under a frozen clock (same fetchedAt) and identical first/last cues, editing a middle cue changes transcriptFingerprint!
    const { transcriptFingerprint } = await import('../src/core/youtube-subtitles');
    const threeCueInitial: StoredTranscript = {
      ...initial,
      cues: [
        { startMs: 0, endMs: 1000, text: 'Same intro' },
        { startMs: 1000, endMs: 2000, text: 'Original middle' },
        { startMs: 2000, endMs: 3000, text: 'Same outro' },
      ],
    };
    const threeCueManual: StoredTranscript = {
      ...threeCueInitial,
      cues: [
        { startMs: 0, endMs: 1000, text: 'Same intro' },
        { startMs: 1000, endMs: 2000, text: 'Edited manual middle' },
        { startMs: 2000, endMs: 3000, text: 'Same outro' },
      ],
    };
    await store.save(materialId, version, threeCueManual);
    expect(transcriptFingerprint(threeCueInitial)).not.toBe(transcriptFingerprint(threeCueManual));
    expect(await store.save(materialId, version, { ...lateDirect, fetchedAt: threeCueInitial.fetchedAt }, {
      expectedFetchedAt: threeCueInitial.fetchedAt,
      expectedFingerprint: transcriptFingerprint(threeCueInitial),
    })).toBe(false);
    expect(await store.read(materialId, version)).toEqual(threeCueManual);
  });
});

import { inspectYtDlpSubtitleFilename } from '../src/plugin/yt-dlp-bridge';

describe('yt-dlp argument and filename safety', () => {
  it('passes --no-plugin-dirs and ignores videoId text when inferring auto-caption status', () => {
    const args = buildYtDlpArgs('dQw4w9autoQ', '/tmp/sub');
    expect(args).toContain('--ignore-config');
    expect(args).toContain('--no-plugin-dirs');
    expect(inspectYtDlpSubtitleFilename('dQw4w9autoQ', 'dQw4w9autoQ.en.vtt')).toEqual({
      language: 'en',
      isAutoGenerated: false,
    });
    expect(inspectYtDlpSubtitleFilename('dQw4w9origQ', 'dQw4w9origQ.zh-Hans.vtt')).toEqual({
      language: 'zh-Hans',
      isAutoGenerated: false,
    });
    expect(inspectYtDlpSubtitleFilename('dQw4w9WgXcQ', 'dQw4w9WgXcQ.en-orig.vtt')).toEqual({
      language: 'en-orig',
      isAutoGenerated: true,
    });
  });
});
