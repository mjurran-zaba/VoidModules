const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const code = fs.readFileSync('extension/lrclib/provider.js','utf8');
const plain = value => value == null ? value : JSON.parse(JSON.stringify(value));
const song = {title:'Song',artists:['Artist'],duration:180};
const track = overrides => ({id:1,trackName:'Song',artistName:'Artist',duration:180,syncedLyrics:'[00:01.00]Hello',...overrides});
function provider(direct, results, broken=false, extra={}) {
 const calls=[];
 const context={module:{exports:{}},URLSearchParams,fetch:async (url,options)=>{
  calls.push(url);
  if (extra.fetch) return extra.fetch(url,options,calls.length);
  return {ok:true,status:200,text:async()=>broken?'invalid JSON':JSON.stringify(url.includes('/search?')?results:direct)};
 }};
 vm.runInNewContext(code,context);
 return {get:context.module.exports.getLyrics,calls};
}
const formats = list => plain(list.map(entry=>entry.format));

test('exact valid response uses one request',async()=>{const p=provider(track(),[]);const result=await p.get(song);assert.ok(Array.isArray(result));assert.equal(result[0].format,'lrc');assert.equal(p.calls.length,1);});
test('reject duration mismatch even at fallback',async()=>{assert.equal(await provider(null,[track({duration:500})]).get(song),null);});
test('reject wrong artist and title from direct and search',async()=>{for(const override of [{artistName:'Other'},{trackName:'Other'}])assert.equal(await provider(track(override),[track(override)]).get(song),null);});
test('keep recording qualifiers',async()=>{for(const qualifier of ['Live','Acoustic','Remix']) assert.equal(await provider(null,[track()]).get({...song,title:`Song (${qualifier})`}),null);});
test('unknown duration uses identity, not zero-second filter',async()=>{assert.ok(await provider(null,[track({duration:500})]).get({...song,duration:0}));});
test('blank synced falls back to plain, skips blank candidate',async()=>{const p=provider(null,[track({syncedLyrics:'  ',plainLyrics:'  '}),track({syncedLyrics:' ',plainLyrics:'Hello'})]);const result=await p.get(song);assert.deepEqual(formats(result),['plain']);});
test('instrumental, malformed and missing duration rejected',async()=>{for(const item of [null,{},'x',track({instrumental:true}),track({duration:null})])assert.equal(await provider(item,[item]).get(song),null);});
test('HTTP error and malformed JSON return null',async()=>{assert.equal(await provider(null,[],true).get(song),null);const c={module:{exports:{}},URLSearchParams,fetch:async()=>({ok:false,status:500})};vm.runInNewContext(code,c);assert.equal(await c.module.exports.getLyrics(song),null);});
test('official video suffix removable without losing album parameter',async()=>{const p=provider(null,[track()]);assert.ok(await p.get({...song,title:'Song (Official Video)',album:'Album'}));assert.ok(p.calls.length<=3);assert.ok(p.calls[1].includes('album_name=Album'));});
test('prefer valid synced over plain and select closest synced',async()=>{const p=provider(null,[track({id:2,syncedLyrics:null,plainLyrics:'Plain'}),track({id:3,duration:184}),track({id:4,duration:181})]);const result=await p.get(song);assert.ok(result[0].sourceUrl.endsWith('/4'));});
test('five seconds boundary accepted, greater rejected',async()=>{assert.ok(await provider(null,[track({duration:185})]).get(song));assert.equal(await provider(null,[track({duration:185.01})]).get(song),null);});
test('empty title does not fetch',async()=>{const p=provider(null,[]);assert.equal(await p.get({title:' '}),null);assert.equal(p.calls.length,0);});
test('malformed synced falls back to valid plain or null',async()=>{assert.deepEqual(formats(await provider(track({syncedLyrics:'not timed',plainLyrics:'Hello'}),[]).get(song)),['plain']);assert.equal(await provider(track({syncedLyrics:'not timed'}),[]).get(song),null);});
test('host standard LRC timestamp variants accepted',async()=>{for(const syncedLyrics of ['[0:01]Hello','[00:01.123]Hello','[001:01:12]Hello','[ar:Artist]\n[00:01.00][00:02.00]Hello'])assert.equal((await provider(track({syncedLyrics}),[]).get(song))[0].format,'lrc');});
test('reject XML mislabelled as lyrics',async()=>{assert.equal(await provider(track({syncedLyrics:'<tt>wrong</tt>',plainLyrics:'<html>Error</html>'}),[]).get(song),null);});
test('punctuation-only title does not fetch',async()=>{const p=provider(null,[]);assert.equal(await p.get({...song,title:'!!!'}),null);assert.equal(p.calls.length,0);});
test('remastered and featured-recording qualifiers are not removed',async()=>{for(const title of ['Song (Remastered 2020)','Song feat. Guest - Live'])assert.equal(await provider(null,[track()]).get({...song,title}),null);});

const lyricsfileWordSync = [
 "version: '1.0'",
 'metadata:',
 '  title: Song',
 '  artist: Artist',
 '  album: Album',
 '  duration_ms: 180000',
 '  instrumental: false',
 'lines:',
 '- text: Hello world',
 '  start_ms: 1000',
 '  end_ms: 2500',
 '  words:',
 "  - text: 'Hello '",
 '    start_ms: 1000',
 '    end_ms: 1500',
 '  - text: world',
 '    start_ms: 1500',
 '    end_ms: 2500',
 '- text: Second line',
 '  start_ms: 3000',
 '  end_ms: 4500',
 'plain: |',
 '  Hello world',
 '  Second line',
].join('\n');

test('lyricsfile word sync becomes first syllable entry with enhanced LRC tags',async()=>{
 const item=track({hasWordSync:true,syncedLyrics:'[00:01.00]Hello world\n[00:03.00]Second line',plainLyrics:'Hello world\nSecond line',lyricsfile:lyricsfileWordSync});
 const result=await provider(item,[item]).get(song);
 assert.deepEqual(formats(result),['syllable','lrc','plain']);
 assert.equal(result[0].lyrics,'[00:01.00]<00:01.00>Hello <00:01.50>world\n[00:03.00]Second line');
 assert.equal(result[1].lyrics,'[00:01.00]Hello world\n[00:03.00]Second line');
 assert.equal(result[2].lyrics,'Hello world\nSecond line');
 assert.ok(result.every(entry=>entry.author==='Artist'&&entry.sourceUrl.endsWith('/1')));
});
test('syllable format matches host validators',async()=>{
 const item=track({hasWordSync:true,syncedLyrics:null,plainLyrics:null,lyricsfile:lyricsfileWordSync});
 const result=await provider(item,[item]).get(song);
 const text=result[0].lyrics;
 const LINE=/^((?:\[\d{1,3}:\d{2}(?:[.:]\d{2,3})?\])+)(.*)$/;
 const ENH=/<(\d{1,3}):(\d{2})(?:[.:](\d{2,3}))?>/g;
 assert.equal(result[0].format,'syllable');
 assert.ok(text.split('\n').every(line=>LINE.test(line)));
 const content=LINE.exec(text.split('\n')[0])[2];
 const tags=[...content.matchAll(ENH)];
 assert.equal(tags.length,2);
 assert.equal(content.slice(tags[0].index+tags[0][0].length,tags[1].index),'Hello ');
 assert.equal(content.slice(tags[1].index+tags[1][0].length),'world');
});
test('lyricsfile-only entry derives lrc and plain when legacy fields are empty',async()=>{
 const item=track({hasWordSync:true,syncedLyrics:null,plainLyrics:null,lyricsfile:lyricsfileWordSync});
 const result=await provider(item,[item]).get(song);
 assert.deepEqual(formats(result),['syllable','lrc','plain']);
 assert.equal(result[1].lyrics,'[00:01.00]Hello world\n[00:03.00]Second line');
 assert.equal(result[2].lyrics,'Hello world\nSecond line');
});
test('line-only lyricsfile without word sync derives lrc and plain, never claims syllable',async()=>{
 const file=["version: '1.0'",'metadata:','  title: Song','  artist: Artist','  instrumental: false','lines:','- text: Hello world','  start_ms: 1000','  end_ms: 2500','- text: Second line','  start_ms: 3000','  end_ms: 4500'].join('\n');
 const item=track({hasWordSync:false,syncedLyrics:null,plainLyrics:null,lyricsfile:file});
 const result=await provider(item,[item]).get(song);
 assert.deepEqual(formats(result),['lrc','plain']);
 assert.equal(result[0].lyrics,'[00:01.00]Hello world\n[00:03.00]Second line');
});
test('indented words style with quoted word text also produces syllable',async()=>{
 const file=[
  "version: '1.0'",'metadata:','  title: Song','  artist: Artist','  instrumental: false','lines:',
  '  - text: Hello world','    start_ms: 1000','    end_ms: 2500','    words:',
  "      - text: 'Hello '",'        start_ms: 1000','      - text: world','        start_ms: 1500',
 ].join('\n');
 const item=track({hasWordSync:true,syncedLyrics:null,plainLyrics:null,lyricsfile:file});
 const result=await provider(item,[item]).get(song);
 assert.deepEqual(formats(result),['syllable','lrc','plain']);
 assert.equal(result[0].lyrics,'[00:01.00]<00:01.00>Hello <00:01.50>world');
});
test('instrumental lyricsfile returns null even if legacy fields exist',async()=>{
 const file=lyricsfileWordSync.replace('instrumental: false','instrumental: true');
 const item=track({hasWordSync:false,lyricsfile:file});
 assert.equal(await provider(item,[item]).get(song),null);
});
test('word arrays not matching line text do not claim syllable',async()=>{
 const file=lyricsfileWordSync.replace('  - text: world','  - text: WORLD');
 const item=track({hasWordSync:true,syncedLyrics:null,plainLyrics:null,lyricsfile:file});
 const result=await provider(item,[item]).get(song);
 assert.deepEqual(formats(result),['lrc','plain']);
});
test('one valid word line keeps syllable; other lines fall back to line text',async()=>{
 const mixed=[
  "version: '1.0'",'metadata:','  title: Song','  artist: Artist','  instrumental: false','lines:',
  '- text: Hello world','  start_ms: 1000','  words:',
  "  - text: 'Hello '",'    start_ms: 1000',
  '  - text: world','    start_ms: 1500',
  '- text: Second line','  start_ms: 3000',
 ].join('\n');
 const item=track({hasWordSync:true,syncedLyrics:null,plainLyrics:null,lyricsfile:mixed});
 const result=await provider(item,[item]).get(song);
 assert.deepEqual(formats(result),['syllable','lrc','plain']);
 assert.equal(result[0].lyrics,'[00:01.00]<00:01.00>Hello <00:01.50>world\n[00:03.00]Second line');
});
test('word text with angle brackets is not emitted as enhanced tags',async()=>{
 const file=lyricsfileWordSync.replace("  - text: world","  - text: '<b>world'").replace('- text: Hello world','- text: Hello <b>world').replace("  - text: 'Hello '","  - text: 'Hello '");
 const item=track({hasWordSync:true,syncedLyrics:null,plainLyrics:null,lyricsfile:file});
 const result=await provider(item,[item]).get(song);
 const syllable=result.find(entry=>entry.format==='syllable');
 if (syllable) assert.ok(!syllable.lyrics.includes('<b>'));
});
test('word-synced candidate outranks line-synced and plain candidates',async()=>{
 const wordItem=track({id:9,hasWordSync:true,lyricsfile:lyricsfileWordSync});
 const lineItem=track({id:8});
 const plainItem=track({id:7,syncedLyrics:null,plainLyrics:'Hello'});
 const result=await provider(null,[plainItem,lineItem,wordItem]).get(song);
 assert.equal(result[0].format,'syllable');
 assert.ok(result[0].sourceUrl.endsWith('/9'));
});
test('malformed lyricsfile degrades to legacy fields',async()=>{
 const item=track({hasWordSync:true,lyricsfile:'not: [valid: yaml\n---\n  - ['});
 const result=await provider(item,[item]).get(song);
 assert.deepEqual(formats(result),['lrc']);
});
test('503 with short Retry-After is retried once; then succeeds',async()=>{
 let calls=0;
 const p=provider(null,[],false,{fetch:async()=>{calls++;if(calls===1)return {ok:false,status:503,headers:{get:key=>key.toLowerCase()==='retry-after'?'1':null}};return {ok:true,status:200,text:async()=>JSON.stringify(track())};}});
 const result=await p.get(song);
 assert.ok(result);
 assert.equal(calls,2);
});
test('429 with long Retry-After is not retried; 503 without Retry-After retried once per endpoint',async()=>{
 const seen=[];
 const p=provider(null,[],false,{fetch:async(url)=>{seen.push(url);return {ok:false,status:429,headers:{get:key=>key.toLowerCase()==='retry-after'?'30':null}};}});
 assert.equal(await p.get(song),null);
 assert.equal(seen.length,2,'one /get and one /search, no retries');
 assert.equal(seen.filter(url=>url.includes('/get?')).length,1);
 const seen2=[];
 const p2=provider(null,[],false,{fetch:async(url)=>{seen2.push(url);return {ok:false,status:503};}});
 assert.equal(await p2.get(song),null);
 assert.equal(seen2.filter(url=>url.includes('/get?')).length,2,'retried once on /get');
});
test('oversized lyric text is dropped before it can fail host validation',async()=>{
 const huge='a'.repeat(1024*1024+10);
 const item=track({id:1,trackName:'Song',artistName:'Artist',duration:180,syncedLyrics:null,plainLyrics:huge});
 assert.equal(await provider(item,[item]).get(song),null);
});
test('author is bounded to host limit',async()=>{
 const longName='A'.repeat(300);
 const item=track({artistName:longName});
 const result=await provider(item,[item]).get({title:'Song',artists:[longName],duration:180});
 assert.ok(result[0].author.length<=256);
});
test('lone surrogate input is sanitized and does not throw',async()=>{
 const p=provider(null,[track()]);
 const result=await p.get({title:'Song\uD800',artists:['Artist'],duration:180});
 assert.ok(p.calls.length>=1,'request made after replacing the lone surrogate');
 assert.ok(p.calls[0].includes('%EF%BF%BD'),'U+FFFD encoded in the request URL');
 assert.ok(Array.isArray(result)||result===null);
 const p2=provider(null,[track()]);
 const r2=await p2.get({title:'Song',artists:['Artist\uDC00'],duration:180});
 assert.ok(p2.calls.length>=1);
 assert.ok(Array.isArray(r2)||r2===null);
});
