const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const code = fs.readFileSync('extension/lrclib/provider.js','utf8');
const song = {title:'Song',artists:['Artist'],duration:180};
const track = overrides => ({id:1,trackName:'Song',artistName:'Artist',duration:180,syncedLyrics:'[00:01.00]Hello',...overrides});
function provider(direct, results, broken=false) {
 const calls=[];
 const context={module:{exports:{}},URLSearchParams,fetch:async url=>{
  calls.push(url);
  return {ok:true,status:200,text:async()=>broken?'invalid JSON':JSON.stringify(url.includes('/search?')?results:direct)};
 }};
 vm.runInNewContext(code,context);
 return {get:context.module.exports.getLyrics,calls};
}
test('exact valid response uses one request',async()=>{const p=provider(track(),[]);assert.equal((await p.get(song)).format,'lrc');assert.equal(p.calls.length,1);});
test('reject duration mismatch even at fallback',async()=>{assert.equal(await provider(null,[track({duration:500})]).get(song),null);});
test('reject wrong artist and title from direct and search',async()=>{for(const override of [{artistName:'Other'},{trackName:'Other'}])assert.equal(await provider(track(override),[track(override)]).get(song),null);});
test('keep recording qualifiers',async()=>{for(const qualifier of ['Live','Acoustic','Remix']) assert.equal(await provider(null,[track()]).get({...song,title:`Song (${qualifier})`}),null);});
test('unknown duration uses identity, not zero-second filter',async()=>{assert.ok(await provider(null,[track({duration:500})]).get({...song,duration:0}));});
test('blank synced falls back to plain, skips blank candidate',async()=>{const p=provider(null,[track({syncedLyrics:'  ',plainLyrics:'  '}),track({syncedLyrics:' ',plainLyrics:'Hello'})]);assert.equal((await p.get(song)).format,'plain');});
test('instrumental, malformed and missing duration rejected',async()=>{for(const item of [null,{},'x',track({instrumental:true}),track({duration:null})])assert.equal(await provider(item,[item]).get(song),null);});
test('HTTP error and malformed JSON return null',async()=>{assert.equal(await provider(null,[],true).get(song),null);const c={module:{exports:{}},URLSearchParams,fetch:async()=>({ok:false,status:429})};vm.runInNewContext(code,c);assert.equal(await c.module.exports.getLyrics(song),null);});
test('official video suffix removable without losing album parameter',async()=>{const p=provider(null,[track()]);assert.ok(await p.get({...song,title:'Song (Official Video)',album:'Album'}));assert.ok(p.calls.length<=3);assert.ok(p.calls[1].includes('album_name=Album'));});
test('prefer valid synced over plain and select closest synced',async()=>{const p=provider(null,[track({id:2,syncedLyrics:null,plainLyrics:'Plain'}),track({id:3,duration:184}),track({id:4,duration:181})]);assert.ok((await p.get(song)).sourceUrl.endsWith('/4'));});
test('five seconds boundary accepted, greater rejected',async()=>{assert.ok(await provider(null,[track({duration:185})]).get(song));assert.equal(await provider(null,[track({duration:185.01})]).get(song),null);});
test('empty title does not fetch',async()=>{const p=provider(null,[]);assert.equal(await p.get({title:' '}),null);assert.equal(p.calls.length,0);});
test('malformed synced falls back to valid plain or null',async()=>{assert.equal((await provider(track({syncedLyrics:'not timed',plainLyrics:'Hello'}),[]).get(song)).format,'plain');assert.equal(await provider(track({syncedLyrics:'not timed'}),[]).get(song),null);});
test('host standard LRC timestamp variants accepted',async()=>{for(const syncedLyrics of ['[0:01]Hello','[00:01.123]Hello','[001:01:12]Hello','[ar:Artist]\n[00:01.00][00:02.00]Hello'])assert.equal((await provider(track({syncedLyrics}),[]).get(song)).format,'lrc');});
test('reject XML mislabelled as lyrics',async()=>{assert.equal(await provider(track({syncedLyrics:'<tt>wrong</tt>',plainLyrics:'<html>Error</html>'}),[]).get(song),null);});
test('punctuation-only title does not fetch',async()=>{const p=provider(null,[]);assert.equal(await p.get({...song,title:'!!!'}),null);assert.equal(p.calls.length,0);});
test('remastered and featured-recording qualifiers are not removed',async()=>{for(const title of ['Song (Remastered 2020)','Song feat. Guest - Live'])assert.equal(await provider(null,[track()]).get({...song,title}),null);});
