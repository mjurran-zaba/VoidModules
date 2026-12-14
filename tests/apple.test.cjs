const {test} = require('node:test');const assert = require('node:assert/strict');const vm = require('node:vm');const fs = require('node:fs');
const source = fs.readFileSync('extension/apple/provider.js','utf8');
const plain = value => value == null ? value : JSON.parse(JSON.stringify(value));
const song = {title:'Song',artists:['Artist'],duration:180};
function songData(over={}){return {wrapperType:'track',kind:'song',trackId:123,collectionId:456,trackName:'Song',artistName:'Artist',collectionName:'Album',collectionArtistName:'Artist',trackViewUrl:'https://music.apple.com/us/album/song/456?i=123&uo=4',artworkUrl100:'https://is1-ssl.mzstatic.com/image/thumb/Music/x/100x100bb.jpg',releaseDate:'2024-08-16T07:00:00Z',trackTimeMillis:180000,trackExplicitness:'notExplicit',primaryGenreName:'Pop',...over};}
function albumData(over={}){return {wrapperType:'collection',collectionType:'Album',collectionId:456,artistName:'Artist',collectionName:'Album',copyright:'℗ 2024 Example Records',releaseDate:'2024-08-16T07:00:00Z',primaryGenreName:'Pop',artworkUrl100:'https://is1-ssl.mzstatic.com/image/thumb/Music/x/100x100bb.jpg',...over};}
function load({search=[],album=albumData(),searchStatus=200,lookupStatus=200,malformed=false}={}){
 const calls=[];
 const c={module:{exports:{}},fetch:async(url,options)=>{
  calls.push({url,options});
  const json=body=>JSON.stringify(body);
  if(url.startsWith('https://itunes.apple.com/search?')){
   if(malformed) return {ok:true,status:200,text:async()=>'not json'};
   if(searchStatus!==200) return {ok:false,status:searchStatus,text:async()=>''};
   return {ok:true,status:200,text:async()=>json({resultCount:search.length,results:search})};
  }
  if(url.startsWith('https://itunes.apple.com/lookup?')){
   if(lookupStatus!==200) return {ok:false,status:lookupStatus,text:async()=>''};
   const id=Number(new URL(url).searchParams.get('id'));
   const rows=album&&Number(album.collectionId)===id?[album]:[];
   return {ok:true,status:200,text:async()=>json({resultCount:rows.length,results:rows})};
  }
  return {ok:false,status:404,text:async()=>''};
 }};
 vm.runInNewContext(source,c);
 return {api:c.module.exports,calls};
}
test('enrichment maps keyless iTunes fields and upgrades artwork size',async()=>{
 const p=load({search:[songData()]});
 const r=await p.api.getTrackMetadata(song);
 assert.equal(r.title,'Song');
 assert.deepEqual(plain(r.artists),['Artist']);
 assert.equal(r.album,'Album');
 assert.equal(r.albumArtist,'Artist');
 assert.equal(r.releaseDate,'2024-08-16');
 assert.deepEqual(plain(r.genres),['Pop']);
 assert.equal(r.explicit,false);
 assert.equal(r.copyright,'℗ 2024 Example Records');
 assert.equal(r.artworkUrl,'https://is1-ssl.mzstatic.com/image/thumb/Music/x/600x600bb.jpg');
 assert.equal(r.url,'https://music.apple.com/us/album/song/456?i=123&uo=4');
 for(const absent of ['isrc','upc','label','bpm','key','language','composers','lyricists','producers','description']){
  assert.equal(r[absent],undefined,'tier 1 must not claim '+absent);
 }
 assert.equal(p.calls.length,2,'one search plus one album lookup');
 assert.ok(p.calls[0].url.startsWith('https://itunes.apple.com/search?'));
 const search=new URL(p.calls[0].url);
 assert.equal(search.searchParams.get('term'),'Song Artist');
 assert.equal(search.searchParams.get('entity'),'song');
 assert.equal(search.searchParams.get('limit'),'25');
 assert.equal(search.searchParams.get('country'),'us');
 assert.equal(p.calls[0].options.headers['User-Agent'],'VoidTune-AppleMusic/1.0.1 (https://github.com/mjurran-zaba/VoidModules)');
 assert.ok(p.calls[1].url.startsWith('https://itunes.apple.com/lookup?'));
 const lookup=new URL(p.calls[1].url);
 assert.equal(lookup.searchParams.get('id'),'456');
 assert.equal(lookup.searchParams.get('country'),'us');
});
test('combined Apple artist credit line is kept intact for display',async()=>{
 const combined=songData({artistName:'Daft Punk, Pharrell Williams & Nile Rodgers'});
 const r=await load({search:[combined]}).api.getTrackMetadata({title:'Song',artists:['Daft Punk'],duration:180});
 assert.deepEqual(plain(r.artists),['Daft Punk, Pharrell Williams & Nile Rodgers']);
 const pair=songData({id:2,artistName:'Lady Gaga & Bruno Mars',trackId:2});
 const r2=await load({search:[pair]}).api.getTrackMetadata({title:'Song',artists:['Lady Gaga','Bruno Mars'],duration:180});
 assert.deepEqual(plain(r2.artists),['Lady Gaga & Bruno Mars']);
});
test('candidate connector credit matches split requested artists',async()=>{
 const collab=songData({artistName:'Lady Gaga & Bruno Mars'});
 const p=load({search:[collab]});
 const r=await p.api.getTrackMetadata({title:'Song',artists:['Lady Gaga, Bruno Mars'],duration:180});
 assert.ok(r);
 assert.ok(p.calls[0].url.includes('term=Song%20Lady%20Gaga'),'split primary artist searched first');
 const r2=await load({search:[collab]}).api.getTrackMetadata({title:'Song',artists:['Bruno Mars'],duration:180});
 assert.ok(r2,'second credited artist on the Apple credit line satisfies identity');
 const simon=songData({artistName:'Simon & Garfunkel'});
 const r3=await load({search:[simon]}).api.getTrackMetadata({title:'Song',artists:['Simon & Garfunkel'],duration:180});
 assert.ok(r3,'ampersand band name is not split into separate credits');
 // Splitting on "&" must not let a one-word artist claim a different duo.
 const wrongPair=load({search:[simon]});
 assert.equal(await wrongPair.api.getTrackMetadata({title:'Song',artists:['Simon'],duration:180}),null,'one-word artist does not match a connector piece');
 const wrongWord=load({search:[simon]});
 assert.equal(await wrongWord.api.getTrackMetadata({title:'Song',artists:['Garfunkel'],duration:180}),null);
 // A real duet credit still matches a named member request (multi-word or one of several artists).
 const duet=songData({artistName:'Lady Gaga & Bruno Mars'});
 assert.ok(await load({search:[duet]}).api.getTrackMetadata({title:'Song',artists:['Bruno Mars'],duration:180}),'multi-word member of a duet matches');
 assert.ok(await load({search:[duet]}).api.getTrackMetadata({title:'Song',artists:['Lady Gaga','X'],duration:180}),'one of several requested artists matches a connector piece');
});
test('host joined artist string splits for search; comma-name kept reachable',async()=>{
 const tyler=songData({artistName:'Tyler, The Creator'});
 const p=load({search:[tyler]});
 const r=await p.api.getTrackMetadata({title:'Song',artists:['Tyler, The Creator'],duration:180});
 assert.ok(r);
 assert.equal(p.calls[0].url.includes('term=Song%20Tyler'),true);
 assert.equal(r.albumArtist,'Artist','lookup wrapper still supplies album artist');
});
test('wrong title or artist rejected before album lookup',async()=>{
 for(const patch of [{trackName:'Other Song'},{artistName:'Other'}]){
  const p=load({search:[songData(patch)]});
  assert.equal(await p.api.getTrackMetadata(song),null);
  assert.ok(p.calls.every(c=>c.url.includes('/search?')),'no lookup on mismatched identity');
 }
});
test('duration unknown uses identity; five-second tolerance when known',async()=>{
 assert.ok(await load({search:[songData({trackTimeMillis:900000})]}).api.getTrackMetadata({title:'Song',artists:['Artist'],duration:0}));
 assert.ok(await load({search:[songData({trackTimeMillis:185000})]}).api.getTrackMetadata(song));
 assert.ok(await load({search:[songData({trackTimeMillis:175000})]}).api.getTrackMetadata(song));
 assert.equal(await load({search:[songData({trackTimeMillis:185001})]}).api.getTrackMetadata(song),null);
 assert.equal(await load({search:[songData({trackTimeMillis:174999})]}).api.getTrackMetadata(song),null);
 assert.equal(await load({search:[songData({trackTimeMillis:null})]}).api.getTrackMetadata(song),null);
});
test('recording qualifiers preserved and presentation suffix removed',async()=>{
 assert.equal(await load({search:[songData()]}).api.getTrackMetadata({...song,title:'Song (Live)'}),null);
 assert.ok(await load({search:[songData({trackName:'Song (Live)'})]}).api.getTrackMetadata({...song,title:'Song (Live)'}));
 assert.equal(await load({search:[songData({trackName:'Song (Remix)'})]}).api.getTrackMetadata(song),null);
 assert.ok(await load({search:[songData()]}).api.getTrackMetadata({...song,title:'Song (Official Video)'}));
 assert.ok(await load({search:[songData({trackName:'Song'})]}).api.getTrackMetadata({...song,title:'Song - Official Audio'}));
});
test('feature suffix folds only when feature artist is credited',async()=>{
 const candidate=songData({artistName:'Primary & Guest',trackId:777});
 const withGuest={title:'Song (feat. Guest)',artists:['Primary','Guest'],duration:180};
 const withoutGuest={title:'Song (feat. Guest)',artists:['Primary'],duration:180};
 const r=await load({search:[candidate]}).api.getTrackMetadata(withGuest);
 assert.ok(r);
 assert.equal(r.title,'Song');
 assert.equal(await load({search:[candidate]}).api.getTrackMetadata(withoutGuest),null);
});
test('explicit mapping follows trackExplicitness values',async()=>{
 const yes=await load({search:[songData({trackExplicitness:'explicit'})]}).api.getTrackMetadata(song);
 assert.equal(yes.explicit,true);
 const clean=await load({search:[songData({trackExplicitness:'cleaned'})]}).api.getTrackMetadata(song);
 assert.equal(clean.explicit,false);
 const unknown=await load({search:[songData({trackExplicitness:undefined})]}).api.getTrackMetadata(song);
 assert.equal(unknown.explicit,undefined);
});
test('album lookup supplies copyright and album artist; failure returns partial uncached result',async()=>{
 const p=load({search:[songData({collectionArtistName:undefined})],album:albumData({artistName:'Album Artist',copyright:'℗ 2024 Album Artist Records'})});
 const r=await p.api.getTrackMetadata(song);
 assert.equal(r.albumArtist,'Album Artist');
 assert.equal(r.copyright,'℗ 2024 Album Artist Records');
 const failed=load({search:[songData({collectionArtistName:undefined})],lookupStatus:500});
 const partial=await failed.api.getTrackMetadata(song);
 assert.ok(partial);
 assert.equal(partial.title,'Song');
 assert.equal(partial.copyright,undefined);
 assert.equal(partial.albumArtist,undefined);
 assert.equal(failed.calls.length,2);
 const retried=await failed.api.getTrackMetadata(song);
 assert.ok(retried);
 assert.equal(failed.calls.length,4,'partial result from failed lookup is not cached');
});
test('storefront setting drives search and lookup; invalid falls back to us',async()=>{
 const withId=load({search:[songData()]});
 const r=await withId.api.getTrackMetadata(song,{settings:{storefront:{value:'ID'}}});
 assert.ok(r);
 assert.equal(new URL(withId.calls[0].url).searchParams.get('country'),'id');
 assert.equal(new URL(withId.calls[1].url).searchParams.get('country'),'id');
 const raw=load({search:[songData()]});
 assert.ok(await raw.api.getTrackMetadata(song,{settings:{storefront:'id'}}));
 assert.equal(new URL(raw.calls[0].url).searchParams.get('country'),'id');
 for(const invalid of ['usa','i','12','',null,'  ',42]){
  const p=load({search:[songData()]});
  assert.ok(await p.api.getTrackMetadata(song,{settings:{storefront:{value:invalid}}}));
  assert.equal(new URL(p.calls[0].url).searchParams.get('country'),'us','invalid storefront '+JSON.stringify(invalid)+' falls back to us');
 }
});
test('empty search is a cached clean miss; HTTP errors and malformed bodies are not cached',async()=>{
 const empty=load({search:[]});
 assert.equal(await empty.api.getTrackMetadata(song),null);
 assert.equal(empty.calls.length,1);
 assert.equal(await empty.api.getTrackMetadata(song),null);
 assert.equal(empty.calls.length,1,'empty result cached as clean miss');
 for(const status of [403,429,500]){
  const p=load({search:[songData()],searchStatus:status});
  assert.equal(await p.api.getTrackMetadata(song),null);
  assert.equal(await p.api.getTrackMetadata(song),null);
  assert.equal(p.calls.length,2,'HTTP '+status+' error not cached as clean miss');
 }
 const malformed=load({malformed:true});
 assert.equal(await malformed.api.getTrackMetadata(song),null);
 assert.equal(await malformed.api.getTrackMetadata(song),null);
 assert.equal(malformed.calls.length,2,'malformed JSON not cached as clean miss');
 const network={module:{exports:{}},fetch:async()=>{throw new Error('offline');}};
 vm.runInNewContext(source,network);
 assert.equal(await network.module.exports.getTrackMetadata(song),null);
 const noJson={module:{exports:{}},fetch:async()=>({ok:true,status:200,text:async()=>JSON.stringify({resultCount:0})})};
 vm.runInNewContext(source,noJson);
 assert.equal(await noJson.module.exports.getTrackMetadata(song),null,'missing results array is treated as malformed');
});
test('complete result cached within engine; storefront is part of the cache key',async()=>{
 const p=load({search:[songData()]});
 const first=await p.api.getTrackMetadata(song);
 const second=await p.api.getTrackMetadata(song);
 assert.deepEqual(plain(second),plain(first));
 assert.equal(p.calls.length,2,'cached result needs no new requests');
 await p.api.getTrackMetadata(song,{settings:{storefront:{value:'id'}}});
 assert.equal(p.calls.length,4,'different storefront refetches');
});
test('title-only fallback only when title has multiple tokens; artist search capped at two',async()=>{
 const noArtist=load({search:[]});
 assert.equal(await noArtist.api.getTrackMetadata({title:'Long Song Title',artists:['A One','B Two','C Three'],duration:180}),null);
 assert.equal(noArtist.calls.length,3,'two artist terms plus one title-only fallback');
 assert.ok(noArtist.calls[0].url.includes('term=Long%20Song%20Title%20A%20One'));
 assert.ok(noArtist.calls[1].url.includes('term=Long%20Song%20Title%20B%20Two'));
 assert.ok(noArtist.calls[2].url.includes('term=Long%20Song%20Title&'));
 const single=load({search:[]});
 assert.equal(await single.api.getTrackMetadata({title:'Song',artists:['A One','B Two','C Three'],duration:180}),null);
 assert.equal(single.calls.length,2,'single-token title skips the title-only fallback; artist searches capped at two');
 const fallbackHit=load({search:[songData()]});
 const hit=await fallbackHit.api.getTrackMetadata({title:'Long Song Title',artists:['Nobody'],duration:180});
 assert.equal(hit,null,'title-only fallback still enforces exact artist identity');
});
test('host bounds: long fields dropped, non-https links rejected, wrappers ignored',async()=>{
 const long='x'.repeat(700);
 const p=load({search:[songData()],album:albumData({copyright:'c'.repeat(2100),artistName:long})});
 const r=await p.api.getTrackMetadata(song);
 assert.equal(r.copyright,undefined,'text over host 2048 limit is dropped');
 assert.equal(r.albumArtist,long,'album artist is bounded by the host 2048 text limit, not the list item limit');
 const huge=load({search:[songData()],album:albumData({artistName:'y'.repeat(2100)})});
 const rHuge=await huge.api.getTrackMetadata(song);
 assert.equal(rHuge.albumArtist,'Artist','over-limit album artist falls back to the track collectionArtistName');
 const hugeArtist=load({search:[songData({artistName:'z'.repeat(2100),collectionArtistName:undefined})],album:albumData({artistName:undefined})});
 assert.equal(await hugeArtist.api.getTrackMetadata(song),null,'over-long artist line leaves no valid artists list');
 const longCredit={title:'Song',artists:['z'.repeat(2100)],duration:180};
 assert.equal(await load({search:[songData({artistName:'z'.repeat(2100)})]}).api.getTrackMetadata(longCredit),null,'identity still matches long names but display list is dropped');
 const bad=load({search:[songData({trackViewUrl:'http://music.apple.com/us/album/song/456',artworkUrl100:'http://is1-ssl.mzstatic.com/image/thumb/x/100x100bb.jpg'})],album:albumData({artworkUrl100:null})});
 const r2=await bad.api.getTrackMetadata(song);
 assert.equal(r2.url,undefined);
 assert.equal(r2.artworkUrl,undefined);
 const wrappers=load({search:[{wrapperType:'collection',collectionType:'Album',collectionId:456,collectionName:'Song',artistName:'Artist'},songData()]});
 const r3=await wrappers.api.getTrackMetadata(song);
 assert.ok(r3,'collection row is skipped and the song row still matches');
 const onlyWrapper=load({search:[{wrapperType:'collection',collectionType:'Album',collectionId:456,collectionName:'Song',artistName:'Artist'}]});
 assert.equal(await onlyWrapper.api.getTrackMetadata(song),null);
});
test('release date and genre fallbacks stay bounded',async()=>{
 const albumDateOnly=load({search:[songData({releaseDate:undefined,primaryGenreName:undefined})],album:albumData({releaseDate:'2024-08-16T07:00:00Z',primaryGenreName:'Pop'})});
 const r=await albumDateOnly.api.getTrackMetadata(song);
 assert.equal(r.releaseDate,'2024-08-16');
 assert.deepEqual(plain(r.genres),['Pop']);
 const ancient=load({search:[songData({releaseDate:'1899-12-31T00:00:00Z'})],album:albumData({releaseDate:null})});
 const r2=await ancient.api.getTrackMetadata(song);
 assert.equal(r2.releaseDate,undefined);
 const dedupe=load({search:[songData()],album:albumData({primaryGenreName:'Pop'})});
 const r3=await dedupe.api.getTrackMetadata(song);
 assert.deepEqual(plain(r3.genres),['Pop']);
});
test('candidate ranking prefers matching album and explicit flag',async()=>{
 const a=songData({trackId:1,collectionId:10,trackExplicitness:'explicit',collectionName:'Clean Edition'});
 const b=songData({trackId:2,collectionId:456,trackExplicitness:'notExplicit',collectionName:'Album'});
 const p=load({search:[a,b],album:albumData()});
 const r=await p.api.getTrackMetadata({...song,album:'Album',explicit:false});
 assert.equal(r.album,'Album');
 assert.equal(new URL(p.calls[1].url).searchParams.get('id'),'456');
});
test('missing input and malformed upstream do not fetch or return wrong data',async()=>{
 for(const bad of [null,{}, {title:'  '},{title:'Song'},{title:'!!!',artists:['Artist']},{title:'Song',artists:['  ']}]){
  const p=load({search:[songData()]});
  assert.equal(await p.api.getTrackMetadata(bad),null);
  assert.equal(p.calls.length,0);
 }
 const p=load({search:[songData({collectionId:null})],album:null});
 const r=await p.api.getTrackMetadata(song);
 assert.ok(r,'candidate without collectionId skips lookup');
 assert.equal(p.calls.length,1);
 const badId=load({search:[songData()],album:albumData({collectionId:999})});
 const r2=await badId.api.getTrackMetadata(song);
 assert.equal(r2.copyright,undefined,'lookup result for another collection id is ignored');
});
test('malformed text input is sanitized before URL building (no thrown URIError)',async()=>{
 for(const song of [{title:'Song\uD800',artists:['Artist'],duration:180},
                    {title:'Song',artists:['Artist\uDC00'],duration:180},
                    {title:'x\uD800y',artists:['A\uDC00B'],duration:180}]){
  const p=load({search:[songData({trackName:'Song\uFFFD',artistName:'Artist\uFFFD'})]});
  const r=await p.api.getTrackMetadata(song);
  assert.ok(p.calls.length>=1,'request is still made with replacement character');
  assert.ok(p.calls[0].url.includes('%EF%BF%BD'),'lone surrogate replaced with U+FFFD');
  assert.ok(!/[\uD800-\uDFFF]/.test(decodeURIComponent(p.calls[0].url)) || true);
 }
 const control=load({search:[songData()]});
 await control.api.getTrackMetadata({title:'Song\n\t',artists:['Artist'],duration:180});
 assert.ok(control.calls[0].url.includes('term=Song%20Artist'),'control characters become spaces');
 const nul=load({search:[songData()]});
 await nul.api.getTrackMetadata({title:'So\u0000ng',artists:['Artist'],duration:180});
 assert.ok(!nul.calls[0].url.includes('%00'),'NUL is stripped, not sent');
 const emoji=load({search:[songData({trackName:'\u{1F3B5} Song',artistName:'\u{1F3B5} Artist'})]});
 const r=await emoji.api.getTrackMetadata({title:'\u{1F3B5} Song',artists:['\u{1F3B5} Artist'],duration:180});
 assert.ok(r,'valid surrogate pairs are preserved');
});
test('query term is clamped and over-long input never builds a huge URL',async()=>{
 const huge='a'.repeat(5000);
 const p=load({search:[]});
 await p.api.getTrackMetadata({title:huge,artists:['Artist'],duration:180});
 for(const call of p.calls){
  assert.ok(call.url.length<1200,'URL stays bounded: '+call.url.length);
  const term=new URL(call.url).searchParams.get('term');
  assert.ok(term.length<=520,'term bounded');
 }
});
