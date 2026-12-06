const {test}=require('node:test');const assert=require('node:assert/strict');const vm=require('node:vm');const fs=require('node:fs');
const code=fs.readFileSync('extension/betterlyrics-canvas/provider.js','utf8');
const song={title:'Song',artists:['Artist']};
const item={name:'Song',artist:'Artist',videoUrl:'https://example.invalid/video.mp4',static:'https://example.invalid/art.jpg'};
function load(body,ok=true){const calls=[];const c={module:{exports:{}},URLSearchParams,fetch:async url=>{calls.push(url);return{ok,json:async()=>body};}};vm.runInNewContext(code,c);return{get:c.module.exports.getCanvas,calls};}
test('Canvas maps supported HTTPS fields and native query keys',async()=>{const p=load(item);const r=await p.get(song);assert.equal(r.videoUrl,item.videoUrl);assert.equal(r.staticImage,item.static);const u=new URL(p.calls[0]);assert.equal(u.searchParams.get('s'),'Song');assert.equal(u.searchParams.get('a'),'Artist');assert.equal(p.calls.length,1);});
test('Canvas static-only returns null',async()=>{assert.equal(await load({...item,videoUrl:null}).get(song),null);});
test('Canvas wrong title/artist rejected',async()=>{for(const patch of [{name:'Other'},{artist:'Other'}])assert.equal(await load({...item,...patch}).get(song),null);});
test('Canvas rejects unsafe URLs',async()=>{for(const videoUrl of ['http://example.invalid/a','https://user:pass@example.invalid/a','file:///a','https://example.invalid/a b'])assert.equal(await load({...item,videoUrl}).get(song),null);});
test('Canvas null/error/missing input safe',async()=>{assert.equal(await load(null).get(song),null);assert.equal(await load(item,false).get(song),null);const p=load(item);assert.equal(await p.get({title:'Song'}),null);assert.equal(p.calls.length,0);});
test('vertical animation alone satisfies contract',async()=>{assert.ok(await load({...item,videoUrl:null,animatedVertical:'https://example.invalid/a.m3u8'}).get(song));});
test('Canvas rejects URL exceeding host 2048-char field limit',async()=>{assert.equal(await load({...item,videoUrl:'https://example.invalid/'+ 'x'.repeat(2048)}).get(song),null);});

test('storefront supports host raw and wrapped settings',async()=>{for(const storefront of ['ID',{value:' ID '}]){const p=load(item);assert.ok(await p.get(song,{settings:{storefront}}));assert.equal(new URL(p.calls[0]).searchParams.get('storefront'),'id');}});
test('invalid storefront fails without network request',async()=>{for(const storefront of ['','indonesia','../us','u1']){const p=load(item);assert.equal(await p.get(song,{settings:{storefront}}),null);assert.equal(p.calls.length,0);}});
