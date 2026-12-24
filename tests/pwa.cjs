const {openBaseChoices}=require('./ai-routine-navigation.cjs');
// Real, unmodified assets/hashes and service worker. Never contacts production.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),os=require('node:os'),cp=require('node:child_process'),assert=require('node:assert/strict');
const {chromium}=require('playwright');const root=path.resolve(__dirname,'..'),out=path.join(root,'test-results');fs.mkdirSync(out,{recursive:true});
const targetVersion=fs.readFileSync(path.join(root,'index.html'),'utf8').match(/workout-app-version" content="(\d+)"/)[1];
const baseline=process.env.PWA_BASELINE||'1b0486e920a5f24cd07c9ad2a693dabb6639a1cb',profile=fs.mkdtempSync(path.join(os.tmpdir(),'workout-ci-pwa-'));let candidate=false;
const server=http.createServer((req,res)=>{const url=new URL(req.url,'http://localhost');if(!url.pathname.startsWith('/workout-app/')){res.writeHead(404).end();return;}const file=url.pathname.slice('/workout-app/'.length)||'index.html';if(!/^[a-zA-Z0-9_.-]+$/.test(file)){res.writeHead(403).end();return;}try{const bytes=candidate?fs.readFileSync(path.join(root,file)):cp.execFileSync('git',['show',baseline+':'+file],{cwd:root});res.setHeader('Cache-Control','no-store');res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.html')?'text/html':file.endsWith('.webmanifest')?'application/manifest+json':'application/octet-stream');res.end(bytes);}catch{res.writeHead(404).end();}});
let context,page;const errors=[];
async function launch(){context=await chromium.launchPersistentContext(profile,{headless:true,viewport:{width:390,height:844},serviceWorkers:'allow'});await context.addInitScript(()=>{window.showSaveFilePicker=undefined;});page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>fs.appendFileSync(path.join(out,'pwa-console.log'),m.type()+': '+m.text()+'\n'));}
const addedNames=['시티드 케이블 오버헤드 익스텐션(EZ바)','시티드 케이블 푸시다운(로프)','시티드 케이블 푸시다운(EZ바)'];
async function values(){return page.evaluate(names=>Object.fromEntries(Object.keys(localStorage).filter(k=>/^bulk-routine-(v9|log-v1|profiles-v1|active-profile-v1|memos-v1|draft-v2|catalog-shared-v1)$|^bulk-routine-(v9|log-v1|memos-v1|draft-v2)::|^bulk-exercise-notes-v1|^bulk-workout-temporary-v1|^ci-backup|^geunlog-athlete-info-v1$/.test(k)).sort().map(k=>{let raw=localStorage.getItem(k);if(k==='bulk-routine-catalog-shared-v1'){const c=JSON.parse(raw);c.삼두=c.삼두.filter(e=>!names.includes(e.n));for(const entries of Object.values(c))for(const e of entries)if(e.addedAt==null)e.addedAt=0;raw=JSON.stringify(c);}return [k,raw];})),addedNames);}

async function mutateAndRestore(backup){
 await page.locator('#modeToggle button').filter({hasText:/^운동$/}).click();
 await page.locator('#btnDirectRecord').click();await page.locator('.direct-record-form input[type=search]').fill('CI browser record');await page.locator('.direct-record-form select').selectOption('가슴');await page.locator('.direct-record-form input[placeholder=kg]').fill('30');await page.locator('.direct-record-form input[placeholder="회"]').fill('10');await page.locator('.direct-record-form button[type=submit]').click();
 const currentLogs=()=>page.evaluate(()=>{const p=JSON.parse(localStorage.getItem('bulk-routine-active-profile-v1'));return JSON.parse(localStorage.getItem('bulk-routine-log-v1'+(p==='기본'?'':'::'+p)));});
 assert.equal((await currentLogs()).flatMap(r=>r.entries).length,2);
 await page.locator('#modeToggle button').filter({hasText:/^기록$/}).click();if((await page.locator('#btnRecordsExpand').textContent()).includes('펼치기'))await page.locator('#btnRecordsExpand').click();await page.locator('.record-edit-trigger').first().click();await page.getByLabel('기록 무게 수정',{exact:true}).fill('25');await page.locator('.record-edit-primary').click();assert((await currentLogs()).some(r=>r.entries.some(e=>e.w==='25')));
 await page.locator('#btnSettings').click();await page.locator('#dataImportFile').setInputFiles({name:'synthetic-backup.json',mimeType:'application/json',buffer:backup});await page.locator('.import-choice-new').click();assert.deepEqual(await currentLogs(),JSON.parse(backup.toString()).profile.logs);await page.locator('#btnSettingsBack').click();
}
(async()=>{await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port+'/workout-app/';try{await launch();await page.goto(url);await page.evaluate(()=>navigator.serviceWorker.ready);await page.waitForFunction(()=>navigator.serviceWorker.controller);
const oldVersion=await page.locator('meta[name=workout-app-version]').getAttribute('content');
await page.evaluate(()=>{const date=new Date(Date.now()+9*3600000).toISOString().slice(0,10),d=new Date(date+'T12:00:00Z'),weekday=['sun','mon','tue','wed','thu','fri','sat'][d.getUTCDay()];const logs=[{date,dayKey:weekday,entries:[{id:'ci-pwa-1',n:'CI press',m:'가슴',w:'20',reps:'10'}]}];localStorage.setItem('bulk-routine-log-v1',JSON.stringify(logs));localStorage.setItem('bulk-routine-profiles-v1',JSON.stringify(['기본','CI isolation']));localStorage.setItem('bulk-routine-log-v1::CI isolation',JSON.stringify([{...logs[0],entries:[{...logs[0].entries[0],id:'ci-other',m:'등'}]}]));const start=new Date(d);start.setUTCDate(start.getUTCDate()-(start.getUTCDay()+6)%7);const end=new Date(start);end.setUTCDate(end.getUTCDate()+6);localStorage.setItem('bulk-workout-temporary-v1',JSON.stringify({format:'workout-temporary-routine',version:1,weekStart:start.toISOString().slice(0,10),weekEnd:end.toISOString().slice(0,10),days:[{date,title:'CI temporary',rest:false,exercises:[{name:'CI press',muscle:'가슴',sets:3,reps:'8~12',rir:'2'}]}]}));localStorage.setItem('ci-backup',JSON.stringify(logs));});await page.reload();await page.locator('#btnSettings').click();const downloaded=page.waitForEvent('download');await page.locator('#btnDataExport').click();const backup=fs.readFileSync(await (await downloaded).path());await page.locator('#btnSettingsBack').click();await mutateAndRestore(backup);await page.evaluate(()=>{
const p=JSON.parse(localStorage.getItem('bulk-routine-active-profile-v1')),suffix=p==='기본'?'':'::'+p;
localStorage.setItem('bulk-exercise-notes-v1'+suffix,JSON.stringify([{m:'가슴',n:'CI press',body:'seat 3 <safe>\nsecond line'}]));
localStorage.setItem('bulk-routine-memos-v1'+suffix,JSON.stringify([{title:'CI guide',body:'Keep this guide'}]));
localStorage.setItem('bulk-routine-draft-v2'+suffix,JSON.stringify({mon:{'CI press':{w:'27',reps:'8',touched:true}}}));
localStorage.setItem('geunlog-athlete-info-v1',JSON.stringify({goal:'hypertrophy',experience:'one3',preferences:'CI preference',excluded:'',equipment:'CI equipment'}));
const c=JSON.parse(localStorage.getItem('bulk-routine-catalog-shared-v1'));c.가슴.push({n:'CI custom catalog',s:5,r:'7~9',rir:'3'});localStorage.setItem('bulk-routine-catalog-shared-v1',JSON.stringify(c));
});await page.reload();const before=await values();
const driveKeys=['geunlog-drive-binding-v1','geunlog-drive-measurement-notes-v1:fixture_file_id','geunlog-drive-stopped-v1'];
let beforeDrive;
if(['192','193'].includes(oldVersion)){
  beforeDrive=await page.evaluate(keys=>{
    const binding={version:1,id:'9eb81909-3b69-49b3-9d77-8a1ce4022c1f',fileId:'fixture_file_id',
      ownerPermit:'12'.repeat(24),epoch:'fixture-epoch',plan:'기본',planList:localStorage.getItem('bulk-routine-profiles-v1'),
      accountId:'fixture-owner',ready:true,remoteVersion:'9',etag:'"9"',checksum:'a'.repeat(64)};
    localStorage.setItem(keys[0],JSON.stringify(binding));
    localStorage.setItem(keys[1],JSON.stringify({enabled:true,status:'sent',revision:'fixture-revision',
      id:binding.id,accountId:binding.accountId,epoch:binding.epoch,plan:binding.plan,planList:binding.planList}));
    return keys.map(key=>localStorage.getItem(key));
  },driveKeys);
}
const verifyDrive=async()=>{if(beforeDrive)assert.deepEqual(await page.evaluate(keys=>keys.map(key=>localStorage.getItem(key)),driveKeys),beforeDrive);};
await context.close();
await launch();await page.goto(url);assert.deepEqual(await values(),before);candidate=true;
await page.evaluate(async()=>{const reg=await navigator.serviceWorker.getRegistration();await reg.update();await new Promise((resolve,reject)=>{const timer=setTimeout(()=>{clearInterval(poll);reject(Error('SW activation timeout'));},20000);const finish=()=>{clearTimeout(timer);clearInterval(poll);resolve();};navigator.serviceWorker.addEventListener('controllerchange',finish,{once:true});const poll=setInterval(()=>{if(reg.waiting)reg.waiting.postMessage({type:'SKIP_WAITING'});},50);});});
await page.reload();assert.equal(await page.locator('meta[name=workout-app-version]').getAttribute('content'),targetVersion);assert.deepEqual(await values(),before);await verifyDrive();await page.screenshot({path:path.join(out,'pwa-updated.png'),fullPage:true});await context.close();
await launch();await context.setOffline(true);await page.goto(url);assert.equal(await page.locator('meta[name=workout-app-version]').getAttribute('content'),targetVersion);assert.deepEqual(await values(),before);await verifyDrive();assert(await page.locator('#weeklyRecordedSummary').textContent());
await page.locator('#modeToggle button').filter({hasText:/^운동$/}).click();await page.locator('#btnRoutineEdit').click();await page.locator('#btnAiMenu').click();await openBaseChoices(page);await page.locator('#btnBaseChatGPT').click();assert.equal(await page.locator('[data-exchange-copy]').count(),1);assert.equal(await page.locator('[data-exchange-json]').count(),1);await page.locator('.ai-base-survey [data-no]').click();if(await page.locator('#btnBasePlan').count()){await page.locator('[data-ai-menu-close]').click();await page.waitForFunction(()=>!history.state?.workoutAiMenu);}await page.locator('#btnRoutineEdit').click();assert.deepEqual(await values(),before);console.log('PASS external exchange survey available offline after update, storage unchanged');
await mutateAndRestore(backup);assert.deepEqual(errors,[]);await page.screenshot({path:path.join(out,'pwa-offline.png'),fullPage:true});console.log(`PASS real SW ${oldVersion}->${targetVersion}, persistent browser restart, cache activation, synthetic routine/active-profile/guide/draft/catalog/settings/exercise-notes/logs/profiles/temporary/backup equality (only 3 known catalog additions excluded), offline restart`);
console.log('PASS real UI save/edit/backup restore before update and after offline restart; NOT VERIFIED: OS-installed standalone PWA, Android keyboard');
if(beforeDrive)console.log(`PASS v${oldVersion} to v${targetVersion} real service worker and offline restart preserve exact Drive binding and note consent bytes`);
if(['186','187','188','189','190','191'].includes(oldVersion)){
  assert.equal(await page.evaluate(()=>typeof GeunLogDrive),'object');
  await page.locator('#btnSettings').click();
  assert(await page.locator('[data-drive-connect]').isDisabled());
  assert.match(await page.locator('[data-drive-status]').textContent(),/꺼짐/);
  assert.equal(await page.evaluate(()=>localStorage.getItem(GeunLogDrive.key)),null);
  assert.equal(await page.evaluate(()=>document.querySelector('script[src*="accounts.google.com"]')),null);
  assert.equal(await page.locator('#drivePilotSettings').isVisible(),false);
  assert.equal(await page.evaluate(()=>localStorage.getItem('geunlog-drive-pilot-file-v1')),null);
  console.log(`PASS v${oldVersion} to v${targetVersion} offline: versioned Drive module, production OFF and no pilot or Google script`);
}

if(oldVersion==='184'){
  const today=await page.evaluate(()=>CaloriePlan.today());
  await page.locator('#btnSettings').click();
  const goals=page.locator('#calorieGoalForm');
  if(await goals.locator('[data-goal-date]').count()){
    await goals.locator('[data-goal-date]').click();
    const calendar=page.getByRole('dialog',{name:'적용 시작일 선택'});
    await calendar.locator('[data-today]').click();
    await calendar.locator('[data-apply]').click();
    assert.equal(await goals.locator('[name=startDate]').inputValue(),today);
  }else await goals.locator('[name=startDate]').fill(today);
  await goals.locator('[name=training]').fill('2900');
  await goals.locator('[name=rest]').fill('2500');
  await goals.getByRole('button',{name:'목표 저장'}).click();
  await page.waitForFunction(()=>document.getElementById('calorieGoalStatus').textContent.includes('저장했어요'));
  await page.reload();
  if(!(await page.locator('#btnAnalysisExport').isVisible()))await page.locator('#btnSettings').click();
  const pending=page.waitForEvent('download');
  await page.locator('#btnAnalysisExport').click();
  const analysis=JSON.parse(fs.readFileSync(await (await pending).path(),'utf8'));
  assert.equal(analysis.period.end,today);
  assert.equal(analysis.days.at(-1).calorieTargetKcal,2900);
  assert.equal(analysis.days.at(-1).actualIntakeKcal,null);
  assert.deepEqual(errors,[]);
  console.log(`PASS v${oldVersion} to v${targetVersion} update, offline calorie goal save, reload and analysis download`);
}
}catch(e){if(page)await page.screenshot({path:path.join(out,'pwa-failure.png'),fullPage:true}).catch(()=>{});throw e;}finally{if(context)await context.close();await new Promise(r=>server.close(r));fs.rmSync(profile,{recursive:true,force:true});}
if(!process.env.PWA_BASELINE){
  for(const baselineSha of ['eaafb21bede16d419431fbcd9bfccd05dd2d742d','b910aef29f85d940627751e6d8595d14c0195b8f','e0ac79ed961a979a3f9a632df31b30b98ba763b9','ef035478e1c054137e9fdcbdd3d76f1b8bfa0fe8','c898ce54f0195207169f2e83ac41d1bacc968e2f','b8edb75f45660db584586d0183095031c4d92852','26b1bc97ea678a49fe1982e766724f9b42469b12','7a5b07c49398a97609f8fcf45bcdf43d395a4be6','f000c3b33e93d1ace6bca2f425071a7d8e9f72c7']){
    cp.execFileSync(process.execPath,[...process.execArgv,__filename],{
      stdio:'inherit',env:{...process.env,PWA_BASELINE:baselineSha}
    });
  }
}
})().catch(e=>{console.error(e);process.exitCode=1;});
