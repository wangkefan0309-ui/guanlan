import { describe,it,expect } from 'vitest';
import {resolveSource} from '../src/server/source-discovery';
import {platformFeed} from '../src/server/social-feeds';
import {parseRss} from '../src/server/rss';
import {retryAfter, FeedRetryAfter} from '../src/server/feed-fetch';
import {SubscriptionCollector} from '../src/server/subscriptions';
import type {FileStore} from '../src/core/model';
import {makeSourceConfig} from '../src/core/source-management';
import {configureLanguage,uiText} from '../src/ui/i18n';

describe('public source inputs',()=>{
  it('identifies a titleless social post and retains its selected provider',async()=>{
    const channel='<rss version="2.0"><channel><title>Demo posts</title><item><link>https://bsky.app/profile/example.org/post/test</link><description>New workshop notes from our author.</description></item></channel></rss>';
    const source=await resolveSource({input:'https://bsky.app/profile/example.org',kind:'bluesky'},{readFeed:async(url)=>({status:200,url,body:channel})});
    expect(source.feedUrl).toBe('https://bsky.app/profile/example.org/rss');
    expect(makeSourceConfig(source,{id:'leisure',name:'Test',topic:'leisure'}).kind).toBe('bluesky');
    expect(parseRss(channel,source.feedUrl,false,{platform:'rss',kind:'bluesky'})[0]?.title).toContain('workshop');
  });
  it('only accepts a channel-specific PeerTube feed from the submitted origin',async()=>{
    const home=new URL('https://video.example/c/learn/videos');
    const html='<link rel="alternate" type="application/rss+xml" href="https://other.example/feeds/videos.xml?videoChannelId=4"><link rel="alternate" type="application/rss+xml" href="/feeds/videos.xml"><link rel="alternate" type="application/rss+xml" href="/feeds/videos.xml?videoChannelId=8">';
    expect((await platformFeed(home,'peertube',async()=>html)).feedUrl).toBe('https://video.example/feeds/videos.xml?videoChannelId=8');
  });
  it('retains the latest podcast episodes within the parser limit',()=>{
    const items=Array.from({length:205},(_,i)=>'<item><title>Episode '+i+'</title><link>https://pod.example/'+i+'</link><pubDate>'+new Date(1700000000000+i*100000).toUTCString()+'</pubDate></item>').join('');
    const rss='<rss version="2.0"><channel><itunes:author>Author</itunes:author>'+items+'</channel></rss>';
    const episodes=parseRss(rss,'https://pod.example/feed',false,{platform:'rss',kind:'podcast'});
    expect(episodes).toHaveLength(200);expect(episodes[0]?.title).toBe('Episode 204');
  });
});
it('honors an upstream retry date across manual checks and restarts',async()=>{
  const texts=new Map<string,string>();const files:FileStore={read:async p=>texts.get(p)??null,write:async(p,v)=>{texts.set(p,v);},readBinary:async()=>null,writeBinary:async()=>{}};
  let now=Date.parse('2026-11-29T12:00:00Z'),count=0;
  const deps={files,now:()=>new Date(now),readFeed:async()=>{count++;throw new FeedRetryAfter(now+3600000,429);},save:async()=>true};
  const collector=new SubscriptionCollector(deps);const before=await collector.list();
  await collector.configure({revision:before.revision,sources:before.sources.map((s,i)=>({...s.config,topic:i===0?"leisure":s.config.topic,enabled:i===0,feedUrl:i===0?'https://example.org/rss':s.config.feedUrl}))});
  await collector.poll(true);expect(count).toBe(1);now+=150000;await new SubscriptionCollector(deps).poll(true);expect(count).toBe(1);
  expect(retryAfter('60',now)).toBe(now+60000);
});
it('localizes authored text without translating author or quoted titles',()=>{
  configureLanguage('system','en-US');try{expect(uiText('已打开保存过的「{0}」','来讯')).toBe('Opened “来讯”');}finally{configureLanguage('system','zh-CN');}
});
