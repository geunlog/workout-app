const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const Drive = require('../drive-sync.js');
const hash = body => createHash('sha256').update(body).digest('hex');
const stamp = Date.parse('2026-12-04T03:00:00Z');
function analysis(value = 80) {
  return {format:'geunlog-analysis',timezone:'Asia/Seoul',period:{start:'2026-11-07',end:'2026-12-04'},
    exportedAt:new Date().toISOString(), activePlan:'do not export', days:Array.from({length:28},(_, i) => ({
      date:new Date(Date.UTC(2026,10,7+i)).toISOString().slice(0,10),
      dayType:'training',dayTypeSource:'completed_workout',calorieTargetKcal:2900,mealStatus:'assumed_on_target',
      mealStatusSource:'no_meal_record',differenceKcal:null,calorieAssumptionKcal:2900,calorieEstimateKcal:null,
      calculationBasis:'target_assumption',actualIntakeKcal:9000, steps:20000,
      bodyMeasurements:[{time:'08:00',weight:value,waist:null,note:'SECRET',device:'SECRET',muscle:44},
        {time:'09:00',weight:null,waist:null,muscle:44}],
      workoutSets:[{name:'Synthetic press',weight:0,repetitions:10,rir:0,note:'SECRET'}]
    }))};
}
function fixture() {
  const data = new Map(), storage={getItem:k=>data.get(k)??null, setItem:(k,v)=>data.set(k,v)};
  const remote = {file:null, acl:[{id:'owner',type:'user',role:'owner'}], version:1, writes:[], calls:[],
    account:'owner', loseCreate:false, loseUpdate:false, rejectGuard:false, hideFileOnce:false, delay:null};
  const file = () => ({
    ...remote.file, version:String(remote.version), shared:remote.acl.length>1,
    capabilities:{canEdit:true}, ownedByMe:true, owners:[{permissionId:'owner'}], parents:['root'], trashed:false
  });
  const transport = async (href, req) => {
    const u = new URL(href), path = u.pathname, method = req.method || 'GET';
    remote.calls.push({path,method});
    assert.equal(u.origin,'https://www.googleapis.com');
    assert.equal(req.headers.Authorization,'Bearer synthetic-token');
    assert.equal(req.cache,'no-store');
    const respond = (status, payload) => new Response(JSON.stringify(payload),{status,headers:{ETag:'"v'+remote.version+'"'}});
    if (path.endsWith('/about')) return respond(200,{user:{emailAddress:'example@example.test',permissionId:remote.account}});
    if (path.endsWith('/generateIds')) return respond(200,{ids:['file-1']});
    if (method==='POST') {
      assert.equal(u.searchParams.get('ignoreDefaultVisibility'),'true');
      assert.equal(JSON.parse(storage.getItem(Drive.key)).fileId,'file-1');
      if (remote.file) return respond(409,{});
      remote.file=JSON.parse(req.body);
      assert(!JSON.stringify(remote.file).includes('workoutSets'));
      if (remote.loseCreate) { remote.loseCreate=false; throw Error('simulated lost reply'); }
      return respond(200,{id:remote.file.id});
    }
    if (!remote.file) return respond(404,{});
    if (method==='GET' && remote.hideFileOnce) { remote.hideFileOnce=false; return respond(404,{}); }
    if (path.endsWith('/permissions')) return respond(200,{permissions:remote.acl});
    if (method==='PATCH') {
      if (remote.delay) await remote.delay;
      if (remote.rejectGuard || req.headers['If-Match'] !== '"v'+remote.version+'"') return respond(412,{});
      if (req.signal.aborted) throw Error('cancelled');
      remote.file.sha256Checksum=hash(req.body);
      remote.version++;
      remote.writes.push(JSON.parse(req.body));
      if (remote.loseUpdate) { remote.loseUpdate=false; throw Error('simulated lost reply'); }
      return respond(200,file());
    }
    return respond(200,file());
  };
  let queue=Promise.resolve(), weight=80, name='synthetic', list='["synthetic"]', online=true, now=stamp, seq=0;
  const context = {storage, locks:{request(_,action){const next=queue.then(action);queue=next.catch(()=>{});return next;}},
    drive:Drive.api(transport), identity:async()=>({value:'synthetic-token', expires:stamp+60000}),
    profile:()=>({name,list}), snapshot:()=>analysis(weight), sourceStamp:()=>String(weight), online:()=>online,
    clock:()=>now, uuid:()=>String(++seq)};
  function tab() {
    let state;
    const client = Drive.controller({...context,render:value=>{state=value;}});
    return {client, state:()=>state};
  }
  return {remote, data, tab, setWeight:v=>{weight=v;}, setName:v=>{name=v;}, setOnline:v=>{online=v;}, expire:()=>{now+=65000;}};
}
async function consent(tab) {
  await tab.client.authorize();
  assert.equal(tab.state().code,'consent');
  await tab.client.confirm();
}
(async()=>{
  const body = Drive.payload(analysis());
  assert.equal(body.days[0].bodyMeasurements.length,1);
  assert.deepEqual(body.days[0].workoutSets,[{name:'Synthetic press',weight:0,repetitions:10}]);
  assert.equal(body.days[0].actualIntakeKcal,null);
  assert(!JSON.stringify(body).match(/SECRET|do not export|exportedAt|steps/));
  assert.equal(Drive.production(),null);
  assert(!fs.readFileSync('index.html','utf8').includes('accounts.google.com'));
  const f=fixture(), a=f.tab();
  await a.client.sync();
  assert.equal(f.remote.calls.length,0);
  await a.client.authorize();
  await a.client.sync();
  assert.equal(f.remote.calls.length,1);
  assert.equal(a.state().code,'consent');
  await a.client.confirm();
  f.remote.loseCreate=true;
  await a.client.sync();
  assert.equal(a.state().code,'retry');
  assert.equal(f.remote.writes.length,0);
  f.remote.hideFileOnce=true;
  await a.client.sync();
  assert.equal(a.state().code,'done');
  assert.equal(f.remote.calls.filter(x=>x.path.endsWith('/generateIds')).length,1);
  assert.equal(f.remote.calls.filter(x=>x.method==='POST').length,2);
  await a.client.sync();
  assert.equal(f.remote.writes.length,1);
  f.setWeight(82);
  f.remote.loseUpdate=true;
  await a.client.sync();
  assert.equal(a.state().code,'retry');
  await a.client.sync();
  assert.equal(f.remote.writes.length,2);
  assert.equal(a.state().code,'done');
  assert(!Array.from(f.data.values()).join('').match(/synthetic-token|Synthetic press|example@example.test/));

  const b=f.tab();
  await consent(b);
  f.setWeight(83);
  await Promise.all([a.client.sync(),b.client.sync(),b.client.sync()]);
  assert.equal(f.remote.writes.length,3);
  assert.equal(f.remote.writes.at(-1).days[0].bodyMeasurements[0].weight,83);
  f.setOnline(false);
  f.setWeight(84);
  await b.client.sync();
  assert.equal(b.state().code,'offline');
  assert.equal(f.remote.writes.length,3);
  f.setOnline(true);
  await b.client.sync();
  assert.equal(f.remote.writes.length,4);
  f.remote.acl.push({id:'public',type:'anyone',role:'reader'});
  await b.client.sync();
  assert.equal(b.state().code,'remote');
  assert.equal(f.remote.writes.length,4);
  b.client.disconnect();
  const reconnect=b.client.authorize();
  b.client.refresh();
  await reconnect;
  assert.equal(b.state().code,'consent');
  b.client.disconnect();
  await b.client.sync();
  f.remote.account='other';
  await b.client.authorize();
  assert.equal(b.state().code,'binding');
  a.client.disconnect();
  b.client.disconnect();

  const g=fixture(), c=g.tab();
  await consent(c);
  await c.client.sync();
  g.setWeight(85);
  g.remote.rejectGuard=true;
  await c.client.sync();
  assert.equal(c.state().code,'race');
  assert.equal(g.remote.writes.length,1);
  c.client.disconnect();
  await consent(c);
  g.setName('other');
  await c.client.sync();
  assert.equal(c.state().code,'binding');
  g.setName('synthetic');
  c.client.lifecycle(true);
  await c.client.authorize();
  assert.equal(c.state().code,'binding');
  c.client.disconnect();

  const h=fixture(), d=h.tab();
  await consent(d);
  await d.client.sync();
  h.expire();
  await d.client.sync();
  assert.equal(d.state().code,'auth');
  d.client.disconnect();
  const deleted=fixture(), e=deleted.tab();
  await consent(e); await e.client.sync();
  deleted.remote.file=null;
  await e.client.sync();
  assert.equal(e.state().code,'remote');
  assert.equal(deleted.remote.calls.filter(x=>x.method==='POST').length,1);
  e.client.disconnect();
  console.log('PASS Drive wire contract, OFF and consent, whitelist, fixed ID, lost create/update, dedupe, same-browser lock, account/plan, ACL/CAS, offline, expiry and deletion');
})().catch(error=>{console.error(error);process.exitCode=1;});
