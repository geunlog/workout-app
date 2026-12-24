const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {createHash,webcrypto}=require('node:crypto');
const sha=value=>createHash('sha256').update(value).digest('hex');
const permit='ab'.repeat(24), owner='fixture-owner', file='fixture-analysis-file', binding='9eb81909-3b69-49b3-9d77-8a1ce4022c1f';
const origin='https://fixture.invalid', path='/workout-app/', label='fixture@example.test';
const config={origin,clientId:'fixture',inviteHash:sha(permit),accountHash:sha(permit+':'+label),
  ownerFileHash:sha(JSON.stringify(['geunlog-owner-file-v1',owner,file]))};
const text=fs.readFileSync('drive-sync.js','utf8');
const key='geunlog-drive-binding-v1';
function fixture({auto=true, invite=false, account=owner, id=file, uuid=binding, files, acl, changedEmail=false, prior, corrupt=false}={}){
  const data=new Map(prior || []);
  let failKey = null, active = '기본', planList = '["기본","별도"]';
  const storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>{if(k===failKey)throw Error('simulated storage failure');data.set(k,v);},removeItem:k=>data.delete(k)};
  const bodies=[];
  const calls=[];
  let checksum=sha('previous synthetic content'), version=7, state, progress=0;
  const metadata=()=>({id,name:'GeunLog_분석용.json',mimeType:'application/json',ownedByMe:true,shared:false,
    trashed:false,capabilities:{canEdit:true},owners:[{permissionId:account}],parents:['fixture-root'],
    version:String(version),sha256Checksum:checksum,appProperties:{geunlogBinding:uuid}});
  const response=body=>new Response(JSON.stringify(body),{status:200,headers:{ETag:'"'+version+'"'}});
  const transport=async(url,req)=>{
    const u=new URL(url), method=req.method||'GET';calls.push(method+' '+u.pathname);
    assert.equal(req.headers.Authorization,'Bearer synthetic');
    if(u.pathname.endsWith('/about'))return response({user:{emailAddress:changedEmail?'other@example.test':label,permissionId:account}});
    if(u.pathname==='/drive/v3/files'&&method==='GET')return response(files ?? {files:[{id}]});
    if(u.pathname.endsWith('/permissions'))return response({permissions:acl??[{id:account,type:'user',role:'owner'}]});
    if(u.pathname.startsWith('/drive/v2/files/'))return response({id,version:String(version),etag:'"'+version+'"'});
    if(method==='PUT'){
      assert.equal(req.headers['If-Match'],'"'+version+'"');
      assert.equal(u.pathname,'/upload/drive/v2/files/'+file);
      bodies.push(JSON.parse(req.body));
      checksum=sha(req.body);version++;return response({id});
    }
    assert.equal(method,'GET');
    assert(!u.pathname.includes('generateIds'));
    assert.equal(u.pathname,'/drive/v3/files/'+id);
    return response(metadata());
  };
  const env={crypto:webcrypto, TextEncoder, URL, URLSearchParams, AbortController, Response,
    location:{origin,pathname:path,hash:invite?'#drive-sync='+permit:'',search:''},history:{replaceState(){}},
    localStorage:storage, fetch:transport, setTimeout,clearTimeout, console, module:{exports:{}}};
  const patched=text.replace(/\/\* PILOT_CONFIG \*\/ \{[^}]+\}/,'/* PILOT_CONFIG */ '+JSON.stringify({...config,ownerFileHash:auto?config.ownerFileHash:null}));
  vm.runInNewContext(patched,env);
  const Drive=env.module.exports;
  const start=async()=>{
    const integration=await Drive.production();
    if(!integration)return null;
    const ctx={...integration,storage,locks:{request:(_,fn)=>fn()},
      identity:async()=>({value:'synthetic',expires:Date.now()+60000}),
      profile:target=>({name:target?.plan??active,list:planList}),sourceStamp:target=>JSON.stringify([target?.plan,planList,progress]),online:()=>true,
      snapshot:target=>({format:'geunlog-analysis',timezone:'Asia/Seoul',period:{start:'2026-11-07',end:'2026-12-04'},
        days:Array.from({length:28},()=>({date:'2026-12-04',dayType:'training',dayTypeSource:'completed_workout',
          calorieTargetKcal:null,mealStatus:'assumed_on_target',mealStatusSource:'no_meal_record',differenceKcal:null,
          calorieAssumptionKcal:null,calorieEstimateKcal:null,calculationBasis:'unavailable',
          bodyMeasurements:corrupt?[]:[{time:'08:00',weight:80,note:'SECRET NOTE'}],workoutSets:target&&!corrupt?[{name:target.plan,weight:20,repetitions:10,note:'OTHER NOTE'}]:[]}))}),
      uuid:()=>webcrypto.randomUUID(),render:s=>{state=s;}};
    return Drive.controller(ctx);
  };
  return {start,data,calls,bodies,setActive:v=>{active=v},setList:v=>{planList=v},change:()=>{progress++},fail:k=>{failKey=k},get state(){return state},get checksum(){return checksum},get version(){return version}};
}
const writes=f=>f.calls.filter(c=>/^(POST|PUT|PATCH) /.test(c));
(async()=>{
  // Gate cannot bootstrap from path or file name. It never loads GIS or reads metadata on init.
  const disabled=fixture({auto:false});assert.equal(await disabled.start(),null);assert.deepEqual(disabled.calls,[]);
  assert.equal(await fixture({auto:false,invite:true}).start(),null);
  for(const opts of [{},{invite:true},{changedEmail:true},{uuid:'fa781909-3b69-49b3-9d77-8a1ce4022c1f'}]){
    const f=fixture(opts),c=await f.start();
    assert(c);assert.deepEqual(f.calls,[]);await c.authorize();
    assert.equal(f.state.code,'consent');assert(!f.data.has(key));assert.deepEqual(writes(f),[]);
    await c.confirm();await c.sync();assert.equal(f.state.code,'done');
    assert.equal(writes(f).length,1);const b=JSON.parse(f.data.get(key));assert.equal(b.fileId,file);
    assert.equal(b.ready,true);
    const note=JSON.parse(f.data.get('geunlog-drive-measurement-notes-v1:'+file));
    assert.equal(note.enabled,true);assert.equal(note.epoch,b.epoch);
    assert.equal(f.bodies[0].days[0].bodyMeasurements[0].note,'SECRET NOTE');
    assert(!JSON.stringify(f.bodies[0]).includes('OTHER NOTE'));
    assert.equal(b.enrollment,'owner-v1');assert.equal(b.id,opts.uuid??binding);assert(!Object.hasOwn(b,'ownerPermit'));
    assert.equal(f.version,8);c.disconnect();
  }
  for(const opts of [{account:'wrong-owner'},{id:'wrong-file'},{uuid:'invalid-app-binding'},{uuid:null},
    {files:{files:[]}},{files:{files:[{id:file},{id:'other'}]}},{files:{files:[{id:file}],nextPageToken:'more'}},
    {files:{files:[{id:file}],incompleteSearch:true}},{acl:[{id:owner,type:'user',role:'owner'},{id:'other',type:'user',role:'reader'}]},
    {invite:true,id:'wrong-file'},{invite:true,account:'wrong-owner'}]){
    const f=fixture(opts),c=await f.start(),before=f.checksum;
    await c.authorize();assert(['remote','binding'].includes(f.state.code));await c.confirm();await c.sync();
    assert.deepEqual(writes(f),[]);assert(!f.data.has(key));assert.equal(f.checksum,before);assert.equal(f.version,7);c.disconnect();
  }
  // Existing v192 bindings cannot be used to bypass the new exact-file gate.
  const legacy={version:1,id:binding,fileId:'wrong-file',ownerPermit:permit,epoch:'legacy-epoch',
    accountId:owner,plan:'기본',planList:'["기본","별도"]',ready:true,parent:'fixture-root',
    remoteVersion:'7',etag:'"7"',checksum:sha('previous synthetic content')};
  const prior=fixture({id:'wrong-file',prior:[[key,JSON.stringify(legacy)]]}),pc=await prior.start();
  await pc.authorize();assert.equal(prior.state.code,'binding');
  assert.deepEqual(prior.calls,['GET /drive/v3/about']);assert.deepEqual(writes(prior),[]);
  assert.equal(prior.data.get(key),JSON.stringify(legacy));pc.disconnect();
  const invalidLegacy={...legacy,id:'invalid-app-binding',fileId:file};
  const inv=fixture({uuid:'invalid-app-binding',prior:[[key,JSON.stringify(invalidLegacy)]]}),ic=await inv.start();
  await ic.authorize();assert.equal(inv.state.code,'remote');assert.deepEqual(writes(inv),[]);ic.disconnect();
  // No same-epoch local target substitution can ride an already verified session.
  const swap=fixture(),sc=await swap.start();await sc.authorize();await sc.confirm();
  const original=JSON.parse(swap.data.get(key));
  swap.data.set(key,JSON.stringify({...original,fileId:'wrong-file'}));
  await sc.sync();assert.equal(swap.state.code,'binding');assert.deepEqual(writes(swap),[]);
  sc.disconnect();
  const nk='geunlog-drive-measurement-notes-v1:'+file;
  const old={...legacy,fileId:file,id:binding};
  const oldNote={enabled:true,status:'sent',revision:'original',id:old.id,accountId:old.accountId,
    epoch:old.epoch,plan:old.plan,planList:old.planList};
  for (const previous of [null,{...oldNote,enabled:false,status:'clean'},oldNote]) {
    const f=fixture({prior:[[key,JSON.stringify(old)],...(previous?[[nk,JSON.stringify(previous)]]:[])]});
    f.setActive('별도');
    const c=await f.start(); await c.authorize(); await c.sync();
    assert.equal(f.state.code,'done');assert.equal(f.state.binding.plan,'기본');
    assert.equal(f.bodies[0].days[0].workoutSets[0].name,'기본');
    assert.equal(f.bodies[0].days[0].bodyMeasurements[0].note,previous?.enabled?'SECRET NOTE':undefined);
    const before=JSON.parse(f.data.get(key));
    f.setActive('기본');c.lifecycle();f.setActive('별도');c.lifecycle();
    await c.sync();assert.equal(f.bodies.length,1);assert(!f.data.has('geunlog-drive-stopped-v1'));
    if(!previous?.enabled){
      const intent=f.state.scopeConsent;
      assert(intent);assert.equal(await c.approveScope(intent),true);await c.sync();
      assert.equal(f.bodies[1].days[0].bodyMeasurements[0].note,'SECRET NOTE');
      assert.equal(JSON.parse(f.data.get(key)).epoch,before.epoch);
      assert.equal(f.state.scopeConsent,null);
      assert.equal(await c.approveScope(intent),false);
    } else {
      assert.equal(f.data.get(nk),JSON.stringify(oldNote));assert.equal(f.state.scopeConsent,null);
    }
    // A same-epoch plan or list substitution cannot ride the verified session.
    const current=JSON.parse(f.data.get(key));
    f.data.set(key,JSON.stringify({...current,plan:'별도'}));await c.sync();
    assert.equal(f.state.code,'binding');assert.equal(f.bodies.length,previous?.enabled?1:2);c.disconnect();
  }
  // Changes to the saved plan list still fail closed.
  const f=fixture({prior:[[key,JSON.stringify(old)]]}),fc=await f.start();
  await fc.authorize();await fc.sync();f.setList('["기본","별도","추가"]');await fc.sync();
  assert.equal(f.state.code,'binding');assert.equal(f.bodies.length,1);fc.disconnect();
  // Persisted general consent only takes effect after the new binding is committed.
  for(const k of [nk,key]){
    const fail=fixture(),c=await fail.start();await c.authorize();fail.fail(k);
    await c.confirm();await c.sync();assert.deepEqual(writes(fail),[]);
    assert(!fail.data.has(key));assert(!fail.data.has(nk));fail.fail(null);
    c.disconnect();
  }
  // A later revocation wins over a previously rendered consent button.
  const stale=fixture({prior:[[key,JSON.stringify(old)]]}),st=await stale.start();
  await st.authorize();await st.sync();const intent=stale.state.scopeConsent;
  stale.data.set(nk,JSON.stringify({...oldNote,enabled:false,status:'pending',revision:'later'}));
  assert.equal(await st.approveScope(intent),false);await st.sync();
  assert(stale.bodies.every(b=>b.days.every(d=>d.bodyMeasurements.every(m=>!Object.hasOwn(m,'note')))));
  let next=stale.state.scopeConsent;stale.fail(nk);assert.equal(await st.approveScope(next),false);
  stale.fail(null);await st.sync();assert(stale.bodies.every(b=>!JSON.stringify(b).includes('SECRET NOTE')));
  st.disconnect();
  // An old tab's stop marker is never cleared by a view switch.
  const stop=fixture({prior:[[key,JSON.stringify(old)],[nk,JSON.stringify(oldNote)]]}),stopClient=await stop.start();
  await stopClient.authorize();await stopClient.sync();stop.data.set('geunlog-drive-stopped-v1',old.epoch);
  stop.setActive('별도');stopClient.lifecycle();await stopClient.sync();assert.equal(stop.state.code,'off');
  assert.equal(stop.bodies.length,1);assert.equal(stop.data.get('geunlog-drive-stopped-v1'),old.epoch);
  stopClient.disconnect();
  // New enrollment cannot switch its selected plan during first consent.
  const first=fixture(),firstClient=await first.start();await firstClient.authorize();
  first.setActive('별도');firstClient.lifecycle();await firstClient.confirm();await firstClient.sync();
  assert.deepEqual(writes(first),[]);assert(!first.data.has(key));firstClient.disconnect();
  console.log('PASS v194 fixed bound plan, old consent retained, one-time scope expansion, storage failure, stale consent and stop markers');
  const empty=fixture({corrupt:true}),c=await empty.start();await c.authorize();await c.confirm();
  assert.equal(empty.state.code,'empty');assert.deepEqual(writes(empty),[]);assert(!empty.data.has(key));c.disconnect();
  console.log('PASS actual production controller: pinned owner/file and runtime app UUID, obsolete invites do not grant access, no requests on init, consent, no reserve/create, wrong account/file/app UUID, ACL/list completeness and empty protection');
})().catch(error=>{console.error(error);process.exitCode=1;});
