import { parseHTML } from 'linkedom';
import { z } from 'zod';

export const feedKinds = ['auto','bluesky','mastodon','peertube','newsletter','podcast'] as const;
export const feedKindSchema=z.enum(feedKinds);
export type FeedKind=typeof feedKinds[number];

/** Resolve profile input to a durable, public, same-origin feed URL. */
export async function platformFeed(url:URL, requested:FeedKind, readPage:(url:string)=>Promise<string>) {
  const inferred:FeedKind=requested!=='auto'?requested:url.hostname==='bsky.app'?'bluesky':/^\/@[A-Za-z0-9_]+\/?$/.test(url.pathname)?'mastodon':/^\/(?:c|video-channels)\//.test(url.pathname)?'peertube':url.hostname.endsWith('.substack.com')?'newsletter':'auto';
  if(inferred==='auto')return {feedUrl:url.href,kind:inferred};
  if(url.protocol!=='https:'||url.username||url.password)throw new Error('Use a public HTTPS profile or feed address.');
  if(inferred==='bluesky'){
    if(url.hostname!=='bsky.app'||!/^\/profile\/(?:[A-Za-z0-9.-]+|did:(?:plc|web):[\w.:%-]+)(?:\/rss)?\/?$/.test(url.pathname))throw new Error('Paste a Bluesky profile such as https://bsky.app/profile/bsky.app');
    return {feedUrl:url.origin+url.pathname.replace(/\/(?:rss\/?)?$/,'').replace(/\/rss$/,'')+'/rss',kind:inferred};
  }
  if(inferred==='mastodon'){
    if(!/^\/@[A-Za-z0-9_]+(?:\.rss)?\/?$/.test(url.pathname))throw new Error('Paste the Mastodon profile on its home instance.');
    return {feedUrl:url.origin+url.pathname.replace(/\/$/,'').replace(/\.rss$/,'')+'.rss',kind:inferred};
  }
  if(inferred==='peertube'&&url.pathname==='/')return {feedUrl:url.origin+'/feeds/videos.xml',kind:inferred};
  if(inferred==='newsletter'&&url.pathname==='/'&&url.hostname.endsWith('.substack.com'))return {feedUrl:url.origin+'/feed',kind:inferred};
  if(/(?:\.xml|\.rss|\.atom|\/feed(?:s)?)(?:\/|$)/i.test(url.pathname)||url.search)return {feedUrl:url.href,kind:inferred};
  const html=await readPage(url.href);
  const {document}=parseHTML(html);
  const candidates=[...document.querySelectorAll('link[rel~="alternate"][href]')].filter(link=>/application\/(?:rss|atom)\+xml/i.test(link.getAttribute('type')??''));
  for(const entry of candidates){
    const target=new URL(entry.getAttribute('href')!,url);
    if(target.origin!==url.origin||target.username||target.password)continue;
    if(inferred==='peertube'&&(!target.pathname.endsWith('/feeds/videos.xml')||!target.searchParams.has('videoChannelId')&&!target.searchParams.has('accountId')))continue;
    return {feedUrl:target.href,kind:inferred};
  }
  throw new Error('This page did not advertise a matching public feed. Paste its RSS or Atom URL.');
}
