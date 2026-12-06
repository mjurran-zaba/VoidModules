const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const vm=require('node:vm');
const source=fs.readFileSync('extension/spotify/provider.js','utf8');
const song={title:'Song',artists:['Artist']};
function load({title='Song',artist='Artist',label='EXPLICIT',searchStatus=200}={}){
 const calls=[];const c={module:{exports:{}},fetch:async(url,options)=>{calls.push({url,options});const token=url.includes('get_access_token');return {ok:token||searchStatus===200,status:token?200:searchStatus,json:async()=>token?{accessToken:'fixture',accessTokenExpirationTimestampMs:Date.now()+3600000}:{data:{searchV2:{tracksV2:{items:[{item:{data:{id:'abc',name:title,artists:{items:[{profile:{name:artist}}]},albumOfTrack:{name:'Album',coverArt:{sources:[{url:'https://example.invalid/art.jpg'}]}},contentRating:{label}}}}]}}}}};}};vm.runInNewContext(source,c);return{api:c.module.exports,calls};
}
test('metadata uses song artists array and checks exact identity',async()=>{const p=load();const r=await p.api.getTrackMetadata(song);assert.equal(r.title,'Song');assert.equal(r.explicit,true);assert.ok(JSON.parse(p.calls[1].options.body).variables.searchTerm.includes('Artist'));});
test('wrong title or artist rejected',async()=>{for(const override of [{title:'Other'},{artist:'Other'}])assert.equal(await load(override).api.getTrackMetadata(song),null);});
test('nonempty clean label is not explicit',async()=>{assert.equal((await load({label:'NONE'}).api.getTrackMetadata(song)).explicit,false);});
test('credential change invalidates token cache',async()=>{const p=load();await p.api.getTrackMetadata(song,{settings:{spDc:'fixture-a'}});await p.api.getTrackMetadata(song,{settings:{spDc:'fixture-b'}});assert.equal(p.calls.filter(c=>c.url.includes('get_access_token')).length,2);});
test('same credential reuses token in same engine',async()=>{const p=load();await p.api.getTrackMetadata(song);await p.api.getTrackMetadata(song);assert.equal(p.calls.filter(c=>c.url.includes('get_access_token')).length,1);});
test('401 clears token for next lookup without retry loop',async()=>{const p=load({searchStatus:401});assert.equal(await p.api.getTrackMetadata(song),null);assert.equal(p.calls.length,2);await p.api.getTrackMetadata(song);assert.equal(p.calls.filter(c=>c.url.includes('get_access_token')).length,2);});
test('unimplemented Canvas is safe null without network',async()=>{const p=load();assert.equal(await p.api.getCanvas(song),null);assert.equal(p.calls.length,0);});
test('missing artist does not perform broad metadata search',async()=>{const p=load();assert.equal(await p.api.getTrackMetadata({title:'Song'}),null);assert.equal(p.calls.length,0);});
