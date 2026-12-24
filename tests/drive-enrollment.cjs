const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {createHash,webcrypto}=require('node:crypto');
const sha=value=>createHash('sha256').update(value).digest('hex');
const permit='ab'.repeat(24), owner='fixture-owner', file='fixture-analysis-file', binding='9eb81909-3b69-49b3-9d77-8a1ce4022c1f';
const origin='https://fixture.invalid', path='/workout-app/', label='fixture@example.test';
const config={origin,clientId:'fixture',inviteHash:sha(permit),accountHash:sha(permit+':'+label),
  legacyFileHash:sha(JSON.stringify(['geunlog-reconnect-file-v1',permit,file])),
  enrollmentHash:sha(JSON.stringify(['geunlog-owner-enrollment-v1',owner,file,binding]))};
const text=fs.readFileSync('drive-sync.js','utf8');
const key='geunlog-drive-binding-v1';
function fixture({auto=true, invite=false, account=owner, id=file, uuid=binding, files, acl, changedEmail=false, prior, corrupt=false}={}){
  const data=new Map(prior || []);
  const storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)};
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
      assert(!req.body.includes('SECRET NOTE'));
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
  const patched=text.replace(/\/\* PILOT_CONFIG \*\/ \{[^}]+\}/,'/* PILOT_CONFIG */ '+JSON.stringify({...config,enrollmentHash:auto?config.enrollmentHash:null}));
  vm.runInNewContext(patched,env);
  const Drive=env.module.exports;
  const start=async setup=>{
    const integration=await Drive.production(setup);
    if(!integration)return null;
    const ctx={...integration,storage,locks:{request:(_,fn)=>fn()},
      identity:async()=>({value:'synthetic',expires:Date.now()+60000}),
      profile:()=>({name:'기본',list:'["기본"]'}),sourceStamp:()=>String(progress),online:()=>true,
      snapshot:()=>({format:'geunlog-analysis',timezone:'Asia/Seoul',period:{start:'2026-11-07',end:'2026-12-04'},
        days:Array.from({length:28},()=>({date:'2026-12-04',dayType:'training',dayTypeSource:'completed_workout',
          calorieTargetKcal:null,mealStatus:'assumed_on_target',mealStatusSource:'no_meal_record',differenceKcal:null,
          calorieAssumptionKcal:null,calorieEstimateKcal:null,calculationBasis:'unavailable',
          bodyMeasurements:corrupt?[]:[{time:'08:00',weight:80,note:'SECRET NOTE'}],workoutSets:[]}))}),
      uuid:()=>webcrypto.randomUUID(),render:s=>{state=s;}};
    return Drive.controller(ctx);
  };
  return {start,data,calls,get state(){return state},get checksum(){return checksum},get version(){return version}};
}
const writes=f=>f.calls.filter(c=>/^(POST|PUT|PATCH) /.test(c));
(async()=>{
  // Gate cannot bootstrap from path or file name. It never loads GIS or reads metadata on init.
  const disabled=fixture({auto:false});assert.equal(await disabled.start(),null);assert.deepEqual(disabled.calls,[]);
  const setup={invite:origin+path+'#drive-sync='+permit};
  for(const opts of [{},{auto:false,invite:true},{auto:false}]){
    const f=fixture(opts),c=await f.start(!opts.auto&&!opts.invite&&opts.auto===false?setup:undefined);
    assert(c);assert.deepEqual(f.calls,[]);await c.authorize();
    assert.equal(f.state.code,'consent');assert(!f.data.has(key));assert.deepEqual(writes(f),[]);
    await c.confirm();await c.sync();assert.equal(f.state.code,'done');
    assert.equal(writes(f).length,1);const b=JSON.parse(f.data.get(key));assert.equal(b.fileId,file);
    assert.equal(b.ready,true);assert(!f.data.has('geunlog-drive-measurement-notes-v1:'+file));
    if(opts.auto!==false)assert.equal(b.enrollment,'owner-v1');
    assert.equal(f.version,8);c.disconnect();
  }
  for(const opts of [{account:'wrong-owner'},{id:'wrong-file'},{uuid:'fa781909-3b69-49b3-9d77-8a1ce4022c1f'},
    {files:{files:[]}},{files:{files:[{id:file},{id:'other'}]}},{files:{files:[{id:file}],nextPageToken:'more'}},
    {files:{files:[{id:file}],incompleteSearch:true}},{acl:[{id:owner,type:'user',role:'owner'},{id:'other',type:'user',role:'reader'}]},
    {auto:false,invite:true,id:'wrong-file'},{auto:false,invite:true,changedEmail:true}]){
    const f=fixture(opts),c=await f.start(),before=f.checksum;
    await c.authorize();assert(['remote','binding'].includes(f.state.code));await c.confirm();await c.sync();
    assert.deepEqual(writes(f),[]);assert(!f.data.has(key));assert.equal(f.checksum,before);assert.equal(f.version,7);c.disconnect();
  }
  const empty=fixture({corrupt:true}),c=await empty.start();await c.authorize();await c.confirm();
  assert.equal(empty.state.code,'empty');assert.deepEqual(writes(empty),[]);assert(!empty.data.has(key));c.disconnect();
  console.log('PASS actual production controller: synthetic auto enrollment tuple, legacy exact-file fallback, no requests on init, consent, no reserve/create, wrong account/file/app UUID, ACL/list completeness and empty protection');
})().catch(error=>{console.error(error);process.exitCode=1;});
