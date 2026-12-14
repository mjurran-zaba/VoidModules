const {test} = require('node:test');const assert = require('node:assert/strict');const vm = require('node:vm');const fs = require('node:fs');
const source = fs.readFileSync('extension/deezer/provider.js','utf8');
const plain = value => value == null ? value : JSON.parse(JSON.stringify(value));
const song = {title:'Song',artists:['Artist'],duration:180};
function trackData(over={}){return {id:123,title:'Song',isrc:'USUM72409273',link:'https://www.deezer.com/track/123',duration:180,track_position:1,disk_number:1,release_date:'2024-08-16',bpm:120,gain:-11.3,explicit_lyrics:false,contributors:[{id:1,name:'Artist',role:'Main'}],artist:{id:1,name:'Artist'},album:{id:456,title:'Album',cover_xl:'https://cdn-images.dzcdn.net/images/cover/x/1000x1000.jpg',release_date:'2024-08-16'},...over};}
function albumData(over={}){return {id:456,title:'Album',upc:'602475093060',label:'Label',release_date:'2024-08-16',genres:{data:[{id:132,name:'Pop'},{id:106,name:'Electro'}]},artist:{id:1,name:'Artist'},record_type:'single',explicit_lyrics:false,...over};}
function load({search=[],track=null,album=albumData(),searchError=null,trackError=false,albumError=false}={}){
 const calls=[];
 const reply = (data, error=null) => JSON.stringify(error ? {error} : data);
 const c={module:{exports:{}},fetch:async(url,options)=>{
  calls.push({url,options});
  let body,ok=true,status=200;
  if(url.includes('/search/track?')){body=searchError?reply(null,searchError):reply({data:search,total:search.length});}
  else if(url.includes('/track/')){if(trackError){ok=false;status=500;body='oops';}else{
    const id=url.split('/track/')[1].split('?')[0];
    const detail = typeof track==='function' ? track(id) : (track || search.find(item=>String(item.id)===id) || null);
    if(detail) body=reply(detail); else {body=reply(null,{code:800,message:'no data'});}
  }}
  else if(url.includes('/album/')){if(albumError){ok=false;status=500;body='oops';}else body=reply(album);}
  else {ok=false;status=404;body='';}
  return {ok,status,text:async()=>body};
 }};
 vm.runInNewContext(source,c);
 return {api:c.module.exports,calls};
}
test('enrichment maps verified Deezer fields and skips zero bpm',async()=>{
 const p=load({search:[trackData()],track:trackData({bpm:0})});
 const r=await p.api.getTrackMetadata(song);
 assert.equal(r.title,'Song');assert.deepEqual(plain(r.artists),['Artist']);assert.equal(r.album,'Album');
 assert.equal(r.releaseDate,'2024-08-16');assert.deepEqual(plain(r.genres),['Pop','Electro']);assert.equal(r.label,'Label');
 assert.equal(r.isrc,'USUM72409273');assert.equal(r.upc,'602475093060');assert.equal(r.explicit,false);
 assert.equal(r.artworkUrl,'https://cdn-images.dzcdn.net/images/cover/x/1000x1000.jpg');
 assert.equal(r.url,'https://www.deezer.com/track/123');
 assert.equal(r.bpm,undefined);assert.equal(r.composers,undefined);assert.equal(r.lyricists,undefined);assert.equal(r.producers,undefined);
 assert.equal(p.calls.length,3);
 assert.ok(p.calls[0].url.includes('artist%3A%22Artist%22%20track%3A%22Song%22'));
 assert.equal(p.calls[0].options.headers['User-Agent'],'VoidTune-Deezer/1.0.1 (https://github.com/mjurran-zaba/VoidModules)');
});
test('bpm within host range kept and roles mapped to credits',async()=>{
 const contributors=[{name:'Artist',role:'Main'},{name:'Writer One',role:'Composer'},{name:'Lyric Two',role:'Author'},{name:'Prod Three',role:'Producer'},{name:'Mixer Four',role:'Mixer'}];
 const p=load({search:[trackData()],track:trackData({bpm:123.5,contributors})});
 const r=await p.api.getTrackMetadata(song);
 assert.equal(r.bpm,123.5);
 assert.deepEqual(plain(r.composers),['Writer One']);
 assert.deepEqual(plain(r.lyricists),['Lyric Two']);
 assert.deepEqual(plain(r.producers),['Prod Three']);
 assert.deepEqual(plain(r.artists),['Artist']);
 assert.ok(!plain(r.composers).includes('Mixer Four'));
});
test('wrong title or artist rejected before detail fetch',async()=>{
 for(const patch of [{title:'Other Song'},{artist:{id:9,name:'Other'},contributors:[{name:'Other',role:'Main'}]}]){
  const p=load({search:[trackData(patch)]});
  assert.equal(await p.api.getTrackMetadata(song),null);
  assert.ok(p.calls.every(c=>c.url.includes('/search/track?')),'no detail requests on mismatched identity');
 }
});
test('duration unknown uses identity; five-second tolerance when known',async()=>{
 assert.ok(await load({search:[trackData({duration:900})]}).api.getTrackMetadata({title:'Song',artists:['Artist'],duration:0}));
 assert.ok(await load({search:[trackData({duration:185})]}).api.getTrackMetadata(song));
 assert.equal(await load({search:[trackData({duration:185.01})]}).api.getTrackMetadata(song),null);
 assert.equal(await load({search:[trackData({duration:174.99})]}).api.getTrackMetadata(song),null);
 assert.equal(await load({search:[trackData({duration:null})]}).api.getTrackMetadata(song),null);
});
test('recording qualifiers preserved and presentation suffix removed',async()=>{
 assert.equal(await load({search:[trackData()]}).api.getTrackMetadata({...song,title:'Song (Live)'}),null);
 assert.ok(await load({search:[trackData({title:'Song (Live)'})]}).api.getTrackMetadata({...song,title:'Song (Live)'}));
 assert.equal(await load({search:[trackData({title:'Song (Remix)'})]}).api.getTrackMetadata(song),null);
 assert.ok(await load({search:[trackData()]}).api.getTrackMetadata({...song,title:'Song (Official Video)'}));
});
test('feature suffix folds only when feature artist is credited',async()=>{
 const candidate=trackData({id:777,title:'Song',contributors:[{name:'Primary',role:'Main'},{name:'Guest',role:'Featuring'}],artist:{name:'Primary'}});
 const withGuest={title:'Song (feat. Guest)',artists:['Primary','Guest'],duration:180};
 const withoutGuest={title:'Song (feat. Guest)',artists:['Primary'],duration:180};
 const p1=load({search:[candidate]});
 const r=await p1.api.getTrackMetadata(withGuest);
 assert.equal(r.title,'Song');assert.ok(plain(r.artists).includes('Primary'));
 assert.equal(await load({search:[candidate]}).api.getTrackMetadata(withoutGuest),null);
});
test('host joined artist string splits into credits; comma-name kept reachable',async()=>{
 const collab=trackData({contributors:[{name:'Lady Gaga',role:'Main'},{name:'Bruno Mars',role:'Main'}],artist:{id:75491,name:'Lady Gaga'}});
 const p=load({search:[collab]});
 const r=await p.api.getTrackMetadata({title:'Song',artists:['Lady Gaga, Bruno Mars'],duration:180});
 assert.ok(r);
 assert.ok(p.calls[0].url.includes('artist%3A%22Lady%20Gaga%22'),'split primary artist searched first');
 const tyler=trackData({contributors:[{name:'Tyler, The Creator',role:'Main'}],artist:{id:5,name:'Tyler, The Creator'}});
 const p2=load({search:[tyler]});
 const r2=await p2.api.getTrackMetadata({title:'Song',artists:['Tyler, The Creator'],duration:180});
 assert.ok(r2);
 assert.equal(p2.calls.length,3);
});
test('primary artist can be a non-first credited artist',async()=>{
 const candidate=trackData({contributors:[{name:'Lady Gaga',role:'Main'},{name:'Bruno Mars',role:'Main'}],artist:{id:75491,name:'Lady Gaga'}});
 const p=load({search:[candidate]});
 const r=await p.api.getTrackMetadata({title:'Song',artists:['Bruno Mars','Lady Gaga'],duration:180});
 assert.ok(r);
 assert.deepEqual(plain(r.artists),['Lady Gaga','Bruno Mars']);
});
test('searches each requested artist then plain fallback',async()=>{
 const p=load({search:[]});
 assert.equal(await p.api.getTrackMetadata({title:'Song',artists:['A One','B Two'],duration:180}),null);
 assert.equal(p.calls.length,3);
 assert.ok(p.calls[0].url.includes('artist%3A%22A%20One%22'));
 assert.ok(p.calls[1].url.includes('artist%3A%22B%20Two%22'));
 assert.ok(p.calls[2].url.includes('q=Song%20A%20One&limit=25'));
});
test('error 800 is a cached clean miss; quota 4/700 retried once; others fail',async()=>{
 const p=load({searchError:{code:800,message:'no data'}});
 assert.equal(await p.api.getTrackMetadata(song),null);
 assert.equal(p.calls.length,2,'advanced query and plain fallback both answered 800');
 assert.equal(await p.api.getTrackMetadata(song),null);
 assert.equal(p.calls.length,2,'800 miss cached within engine');
 let searchCalls=0;
 const c={module:{exports:{}},fetch:async(url)=>{
  if(!url.includes('/search/track?')) return {ok:true,status:200,text:async()=>JSON.stringify(url.includes('/track/')?trackData():albumData())};
  searchCalls++;
  if(searchCalls===1) return {ok:true,status:200,text:async()=>JSON.stringify({error:{code:4,mode:'quota'}})};
  return {ok:true,status:200,text:async()=>JSON.stringify({data:[trackData()]})};
 }};
 vm.runInNewContext(source,c);
 const r=await c.module.exports.getTrackMetadata({title:'Song',artists:['Artist'],duration:180});
 assert.ok(r);assert.equal(searchCalls,2);
 const p2=load({searchError:{code:600,message:'invalid query'}});
 assert.equal(await p2.api.getTrackMetadata(song),null);
 assert.equal(p2.calls.length,2);
 assert.equal(await p2.api.getTrackMetadata(song),null);
 assert.ok(p2.calls.length>2,'non-800 error is not cached as clean miss');
});
test('server errors are not cached as clean miss',async()=>{
 const p=load({search:[trackData()],trackError:true});
 const first=await p.api.getTrackMetadata(song);
 assert.ok(first);
 const before=p.calls.length;
 const second=await p.api.getTrackMetadata(song);
 assert.ok(second);
 assert.ok(p.calls.length>before,'failed detail fetch refetched');
});
test('album edition mismatch surfaces honestly bounded fields',async()=>{
 const p=load({search:[trackData()],album:albumData({upc:null,label:null,release_date:null,genres:{data:[]}})});
 const r=await p.api.getTrackMetadata(song);
 assert.equal(r.upc,undefined);assert.equal(r.label,undefined);assert.equal(r.genres,undefined);
 assert.equal(r.releaseDate,'2024-08-16');
});
test('host bounds: bpm range, lists, long text, artwork scheme',async()=>{
 const long='x'.repeat(600);
 const many=Array.from({length:40},(_,i)=>({name:`Genre ${i}`.padEnd(10,'y'),role:'Composer'}));
 const p=load({search:[trackData()],track:trackData({bpm:1500,contributors:{length:40,...many}})});
 const r=await p.api.getTrackMetadata(song);
 assert.equal(r.bpm,undefined);
 assert.equal(r.composers,undefined,'object masquerading as contributor list ignored');
 const badLink={id:456,title:'Album',cover_xl:'http://cdn-images.dzcdn.net/images/cover/x/1000x1000.jpg'};
 const p2=load({search:[trackData({link:'http://www.deezer.com/track/123',album:badLink})],track:trackData({bpm:0.5,link:'http://www.deezer.com/track/123',album:badLink})});
 const r2=await p2.api.getTrackMetadata(song);
 assert.equal(r2.bpm,0.5);assert.equal(r2.url,undefined);assert.equal(r2.artworkUrl,undefined);
 const p3=load({search:[trackData()],track:trackData({contributors:many.map((m,i)=>({name:`${m.name}${i}`,role:'Composer'}))})});
 const r3=await p3.api.getTrackMetadata(song);
 assert.equal(r3.composers.length,32);
 const p4=load({search:[trackData()],track:trackData({contributors:[{name:long,role:'Composer'},{name:'Small',role:'Composer'}]})});
 const r4=await p4.api.getTrackMetadata(song);
 assert.deepEqual(plain(r4.composers),['Small']);
});
test('candidate ranking prefers matching album and explicit flag',async()=>{
 const a=trackData({id:1,explicit_lyrics:true,album:{id:10,title:'Clean Edition',cover_xl:'https://cdn-images.dzcdn.net/a.jpg'}});
 const b=trackData({id:2,explicit_lyrics:false,album:{id:456,title:'Album',cover_xl:'https://cdn-images.dzcdn.net/b.jpg'}});
 const p=load({search:[a,b]});
 const r=await p.api.getTrackMetadata({...song,album:'Album',explicit:false});
 assert.equal(r.album,'Album');
 assert.equal(p.calls.find(c=>c.url.includes('/track/')).url,'https://api.deezer.com/track/2');
});
test('missing input and malformed upstream do not fetch or return wrong data',async()=>{
 for(const bad of [null,{}, {title:'  '},{title:'Song'},{title:'!!!',artists:['Artist']}]){
  const p=load({search:[trackData()]});
  assert.equal(await p.api.getTrackMetadata(bad),null);
  assert.equal(p.calls.length,0);
 }
 const c={module:{exports:{}},fetch:async()=>({ok:true,status:200,text:async()=>'not json'})};
 vm.runInNewContext(source,c);
 assert.equal(await c.module.exports.getTrackMetadata(song),null);
 const c2={module:{exports:{}},fetch:async()=>({ok:false,status:429})};
 vm.runInNewContext(source,c2);
 assert.equal(await c2.module.exports.getTrackMetadata(song),null);
});
test('complete result cached within engine; miss cached; only one search per track',async()=>{
 const p=load({search:[trackData()]});
 const first=await p.api.getTrackMetadata(song);
 const second=await p.api.getTrackMetadata(song);
 assert.deepEqual(plain(second),plain(first));
 assert.equal(p.calls.length,3);
 const q=load({searchError:{code:800}});
 await q.api.getTrackMetadata(song);await q.api.getTrackMetadata(song);
 assert.equal(q.calls.length,2);
});
test('lone surrogate and control characters in input are sanitized, not thrown',async()=>{
 const p=load({search:[trackData()]});
 const r=await p.api.getTrackMetadata({title:'Song\uD800',artists:['Artist'],duration:180});
 assert.ok(p.calls.length>=1);
 assert.ok(p.calls[0].url.includes('%EF%BF%BD'));
 assert.ok(r===null||typeof r==='object');
 const nm=load({search:[trackData()]});
 await nm.api.getTrackMetadata({title:'So\u0000ng',artists:['Artist'],duration:180});
 assert.ok(!nm.calls[0].url.includes('%00'),'NUL stripped before query');
 const ctl=load({search:[trackData({title:'Song'})]});
 assert.ok(await ctl.api.getTrackMetadata({title:'Song\n',artists:['Artist'],duration:180}));
 assert.ok(ctl.calls[0].url.includes('q=artist%3A%22Artist%22%20track%3A%22Song%22'));
});
