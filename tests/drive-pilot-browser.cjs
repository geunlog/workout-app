const assert = require('node:assert/strict');
const fs = require('node:fs');
const {createHash} = require('node:crypto');
const {chromium} = require('playwright');
const {execFileSync} = require('node:child_process');

const origin = 'http://localhost:8765';
const path = '/workout-app/';
const invite = '12'.repeat(24);
const sha = text => createHash('sha256').update(text).digest('hex');
const fixtureId = 'fixture_pilot_file_id', fixtureBinding = '9eb81909-3b69-49b3-9d77-8a1ce4022c1f';
const config = {origin, clientId:'fixture', inviteHash:sha(invite), accountHash:sha(invite + ':owner@example.test'),
  ownerFileHash:sha(JSON.stringify(['geunlog-owner-file-v1','fixture-owner',fixtureId]))};
const scope = 'https://www.googleapis.com/auth/drive.file';
const fixtureScript = `window.google = {accounts: {oauth2: {initTokenClient: request => ({
  requestAccessToken: () => request.callback({access_token:'synthetic-token', expires_in:3600, scope:${JSON.stringify(scope)}})
})}}};`;
const supported = new Set(['index.html','app.js','drive-sync.js','style.css','manifest.webmanifest','icon-192.png','icon-512.png']);

async function fixture(browser, width, mode) {
  const context = await browser.newContext({viewport:{width,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
  const errors = [], google = [], sent = [];
  const useV2 = mode.startsWith('owner-') || ['v2', 'etag', 'weak', 'version', 'v2-denied', 'v2-stale', 'checksum'].includes(mode);
  let remote, remoteBody, metadataGate, rejectNextWrite = false, creates = 0, reserves = 0, version = 0;
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin === origin) {
      const asset = url.pathname.split('/').at(-1) || 'index.html';
      if (!supported.has(asset)) return route.fulfill({status:404});
      const legacy = url.searchParams.has('legacy') || url.searchParams.get('v') === '193';
      let body = legacy ? execFileSync('git',['show','f000c3b33e93d1ace6bca2f425071a7d8e9f72c7:'+asset]) : fs.readFileSync(asset);
      if (asset === 'drive-sync.js') {
        body = body.toString().replace(/\/\* PILOT_CONFIG \*\/ \{[^}]+\}/, '/* PILOT_CONFIG */ ' + JSON.stringify(config));
      }
      return route.fulfill({body,contentType:{html:'text/html',css:'text/css',js:'text/javascript'}[asset.split('.').at(-1)]});
    }
    if (url.host === 'accounts.google.com') {
      google.push('gis');
      return route.fulfill({body:fixtureScript,contentType:'text/javascript'});
    }
    if (url.host !== 'www.googleapis.com') return route.abort();
    const method = request.method();
    google.push(method + ' ' + url.pathname);
    const headers = {'access-control-allow-origin':origin,'access-control-expose-headers':'ETag',
      'access-control-allow-methods':'GET, POST, PATCH, PUT, OPTIONS',
      'access-control-allow-headers':'Authorization, Content-Type, If-Match'};
    const etag = () => '"' + version + '"';
    const reply = (json,status=200) => route.fulfill({status,json,headers:{...headers,...(useV2 ? {} : {etag:etag()})}});
    if (method === 'OPTIONS') return route.fulfill({status:204,headers});
    if (url.pathname.endsWith('/about')) return reply({user:{permissionId:['owner-wrong','owner-wrong-id'].includes(mode) ? 'unapproved-owner' : 'fixture-owner',emailAddress:
      ['account','owner-wrong'].includes(mode) ? 'other@example.test' : 'owner@example.test'}});
    if (url.pathname.endsWith('/generateIds')) { reserves++; return reply({ids:['fixture_pilot_file_id']}); }
    if (url.pathname === '/drive/v3/files' && method === 'GET') {
      assert.match(url.searchParams.get('q'),/GeunLog_분석용\.json/);
      const files = !remote || mode === 'owner-missing' ? [] : [{id:remote.id}];
      if (mode === 'owner-duplicate') files.push({id:'other-device'});
      return reply({files,...(mode === 'owner-paginated' ? {nextPageToken:'more'} : {}),
        ...(mode === 'owner-incomplete' ? {incompleteSearch:true} : {})});
    }
    if (url.pathname.endsWith('/permissions')) {
      const permissions = [{id:['owner-wrong','owner-wrong-id'].includes(mode) ? 'unapproved-owner' : 'fixture-owner',role:'owner',type:'user'}];
      if (['acl','owner-acl'].includes(mode)) permissions.push({id:'other',role:'reader',type:'user'});
      return reply({permissions});
    }
    if (url.pathname.startsWith('/drive/v2/files/')) {
      assert.equal(method,'GET');
      if (mode === 'v2-denied') return reply({},403);
      return reply({id:remote.id,version:String(['version','owner-version'].includes(mode) ? version+1 : version),
        etag:mode === 'etag' ? undefined : mode === 'weak' ? 'W/'+etag() : etag()});
    }
    if (method === 'POST') {
      creates++;
      remote = {...request.postDataJSON(),ownedByMe:true,shared:false,trashed:false,owners:[{permissionId:'fixture-owner'}],
        parents:['fixture-root'],capabilities:{canEdit:true}};
      return reply({id:remote.id});
    }
    if (method === 'PATCH' || method === 'PUT') {
      assert.equal(method,useV2 ? 'PUT' : 'PATCH');
      assert.equal(url.pathname,(useV2 ? '/upload/drive/v2/files/' : '/upload/drive/v3/files/')+remote.id);
      assert.equal(url.searchParams.get('uploadType'),'media');
      assert.match(request.headers()['if-match'],/^"[^"\r\n]+"$/);
      if (mode === 'owner-race' || rejectNextWrite) { rejectNextWrite = false; return reply({},412); }
      if (request.headers()['if-match'] !== etag() && !['stale','v2-stale'].includes(mode)) {
        if (mode === 'stale-mutated') remote.sha256Checksum = sha('changed despite 412');
        return reply({},412);
      }
      version++;
      const body = remoteBody = request.postData();
      sent.push(JSON.parse(body));
      remote.sha256Checksum = mode === 'checksum' ? sha('fixture mismatch') : sha(body);
      return reply(remote);
    }
    if (metadataGate && method === 'GET' && url.pathname.startsWith('/drive/v3/files/')) {
      const gate = metadataGate;
      metadataGate = null;
      gate.entered();
      await gate.wait;
    }
    return reply(remote ? {...remote,version:String(version)} : {},remote ? 200 : 404);
  });
  const page = await context.newPage();
  page.on('pageerror',error => errors.push(error.message));
  return {context,page,google,sent,errors,get counts(){return {creates,reserves};},
    fileState() { return {id:remote?.id, body:remoteBody, sha256:remote?.sha256Checksum, version}; },
    rejectWriteOnce() { rejectNextWrite = true; },
    pauseMetadata() {
      let entered, release;
      const started = new Promise(resolve => { entered = resolve; });
      const wait = new Promise(resolve => { release = resolve; });
      metadataGate = {entered, wait};
      return {started, release};
    },
    seedExisting() {
      version = 4;
      remoteBody = 'prior analysis';
      remote = {id:mode === 'owner-wrong-file' ? 'wrong-fixture-file' : fixtureId,name:'GeunLog_분석용.json',mimeType:'application/json',size:'124',
        sha256Checksum: sha('prior analysis'),
        appProperties:{geunlogBinding:mode === 'owner-wrong-binding' ? 'invalid-app-binding' : mode === 'owner-no-binding' ? undefined : fixtureBinding},
        ownedByMe:true,shared:false,
        trashed:false,owners:[{permissionId:['owner-wrong','owner-wrong-id'].includes(mode) ? 'unapproved-owner' : 'fixture-owner'}],parents:['fixture-root'],capabilities:{canEdit:true}};
    },
    externalChange() { version++; remote.sha256Checksum = sha('external edit'); },
    changeAppBinding() {version++;remote.appProperties.geunlogBinding='6a819909-3b69-49b3-9d77-8a1ce4022c1f';},
    async seedV188(){
    const binding = {id:'9eb81909-3b69-49b3-9d77-8a1ce4022c1f',fileId:'fixture_pilot_file_id',created:true};
    remote = {id:binding.fileId,name:'GeunLog_합성_운영검증.json',mimeType:'application/json',size:'0',
      appProperties:{geunlogBinding:binding.id},ownedByMe:true,shared:false,trashed:false,
      owners:[{permissionId:'fixture-owner'}],parents:['fixture-root'],capabilities:{canEdit:true}};
    await context.addInitScript(entry => {
      const key='geunlog-drive-pilot-file-v1';
      if (!localStorage.getItem(key)) localStorage.setItem(key,JSON.stringify(entry));
    }, binding);
    }
  };
}
let navigation = 0;
async function open(page, key) {
  await page.goto(origin + path + '?fixture=' + (++navigation) + (key ? '#drive-pilot=' + key : ''));
  await page.locator('#btnSettings').click();
  return page.locator('#drivePilotSettings');
}
async function openOwner(page, key) {
  await page.goto(origin + path + '?fixture=' + (++navigation) + (key ? '#drive-sync=' + key : ''));
  await page.locator('#btnSettings').click();
  return page.locator('#driveSyncSettings');
}
async function connectOwner(card) {
  await card.getByRole('button',{name:'Google Drive 연결',exact:true}).click();
  await card.getByRole('button',{name:'Google 계정 선택',exact:true}).click();
}
async function checkOwnerLayout(card, width, state) {
  const problems = await card.evaluate(root => {
    const problems = [];
    const actions = root.querySelector('.transfer-actions');
    const area = actions.getBoundingClientRect();
    const buttons = [...actions.querySelectorAll(':scope > .btn-reset:not([hidden])')];
    if (!buttons.length) problems.push('no visible controls');
    const overlap = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
      Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
    const boxes = buttons.map(button => {
      const rect = button.getBoundingClientRect();
      const label = button.textContent.trim();
      const range = document.createRange();
      range.selectNodeContents(button);
      const text = [...range.getClientRects()];
      if (rect.height < 44 || rect.width < 44 || rect.left < area.left - 1 || rect.right > area.right + 1 ||
          rect.left < 0 || rect.right > innerWidth + 1) problems.push('touch bounds: '+ label);
      if (!text.length || button.scrollWidth > button.clientWidth + 1 || button.scrollHeight > button.clientHeight + 1 ||
          text.some(t => t.left < rect.left + 1 || t.right > rect.right - 1 ||
            t.top < rect.top + 1 || t.bottom > rect.bottom - 1)) problems.push('text overflow: '+ label);
      return {rect, label};
    });
    for (let i=0; i<boxes.length; i++) {
      for (let j=i+1; j<boxes.length; j++) {
        if (overlap(boxes[i].rect, boxes[j].rect)) problems.push(boxes[i].label+' overlaps '+boxes[j].label);
      }
    }
    if (document.documentElement.scrollWidth > innerWidth + 1) problems.push('horizontal page overflow');
    return problems;
  });
  assert.deepEqual(problems,[],width+'px '+state);
  await card.screenshot({path:'test-results/drive-owner-'+state+'-'+width+'.png'});
}
async function signIn(card) {
  await card.getByRole('button',{name:'연결 준비'}).click();
  await card.getByRole('button',{name:'시험 Google 계정 선택'}).click();
}
async function seedOwnerRecord(page, date, name) {
  await page.evaluate(({date,name}) => localStorage.setItem('bulk-routine-log-v1', JSON.stringify([{
    date,dayKey:'mon',entries:[{id:'migration-demo',n:name,m:'가슴',w:'30',reps:'9'}]
  }])), {date,name});
}
const mediaRequests = requests => requests.filter(r => /^(PUT|PATCH) \/upload\//.test(r));
async function reconnectInstalledApp(browser, width, mode, outcome) {
  const f = await fixture(browser,width,mode);
  try {
    f.seedExisting();
    const rollsOver = outcome === 'success' && width === 390;
    await f.page.clock.setFixedTime(new Date('2026-12-07T14:59:55Z'));
    const original = f.fileState();
    let card = await openOwner(f.page);
    assert.deepEqual(f.google,[]);
    if (outcome !== 'empty') {
      await seedOwnerRecord(f.page,rollsOver ? '2026-11-10' : '2026-12-07','Synthetic install press');
      card = await openOwner(f.page);
    }
    const records = await f.page.evaluate(() => localStorage.getItem('bulk-routine-log-v1'));
    assert.equal(await card.locator('[data-drive-file], [data-drive-invite], [data-drive-reconnect]').count(),0);
    assert(await card.getByRole('button',{name:'Google Drive 연결'}).isVisible());
    if (outcome === 'success') await checkOwnerLayout(card,width,'auto-ready');
    assert.deepEqual(f.google,[]);
    assert.equal(await f.page.evaluate(() => localStorage.getItem(GeunLogDrive.key)),null);
    await connectOwner(card);
    if (['acl','missing','duplicate','paginated','incomplete','wrong-binding','no-binding'].includes(outcome)) {
      await card.getByText(/파일 또는 권한 확인/).waitFor();
    } else if (['wrong','wrong-file','wrong-id'].includes(outcome)) {
      await card.getByText(/연결한 계정과 플랜/).waitFor();
    } else {
      await card.getByText('전송 동의 필요',{exact:true}).waitFor();
      assert(await card.locator('[data-drive-transfer-notice]').isVisible());
      assert.equal(await f.page.evaluate(() => localStorage.getItem(GeunLogDrive.key)),null);
      assert.deepEqual(f.sent,[]);
      assert.equal(await card.locator('[data-drive-notes]').count(),0);
      assert.match(await card.locator('[data-drive-transfer-notice]').textContent(),/체형 측정 메모 원문/);
      if (outcome === 'success') await checkOwnerLayout(card,width,'auto-consent');
      if (outcome === 'conflict') f.externalChange();
      if (outcome === 'binding-change') f.changeAppBinding();
      await card.getByRole('button',{name:/동기화 ON/}).click();
      if (outcome === 'empty') {
        await card.getByText(/최근 운동·체형 기록이 없어/).waitFor();
        assert.deepEqual(f.fileState(),original);
        assert.deepEqual(mediaRequests(f.google),[]);
      }
      else if (outcome === 'conflict') await card.getByText(/파일이 외부에서 바뀌었어요/).waitFor();
      else if(outcome === 'binding-change') await card.getByText(/파일 또는 권한 확인/).waitFor();
      else {
        await card.getByText('동기화 완료',{exact:true}).waitFor();
        await checkOwnerLayout(card,width,'auto-done');
        assert.equal(f.sent.length,1);
        const bound = await f.page.evaluate(()=>JSON.parse(localStorage.getItem(GeunLogDrive.key)));
        assert.equal(bound.fileId,fixtureId);
        assert.equal(bound.enrollment,'owner-v1');assert(!Object.hasOwn(bound,'ownerPermit'));
        assert.equal(f.sent[0].days.length,28);
        assert(f.sent[0].days.some(day=>day.workoutSets.some(set=>set.name==='Synthetic install press')));
        assert.match(await card.getByRole('link',{name:'Drive 파일 열기'}).getAttribute('href'),/fixture_pilot_file_id$/);
        card = await openOwner(f.page);
        await card.getByText('재인증 필요',{exact:true}).waitFor();
        await connectOwner(card);
        await card.getByText('동기화 완료',{exact:true}).waitFor();
        assert.equal(f.sent.length,1);
        const published = f.fileState();
        assert.equal(sha(published.body),published.sha256);
        if (rollsOver) {
          await f.page.clock.setFixedTime(new Date('2026-12-07T15:00:05Z'));
          assert.equal(await f.page.evaluate(() => CaloriePlan.today()),'2026-12-08');
          assert.equal(await f.page.evaluate(() => localStorage.getItem('bulk-routine-log-v1')),records);
        } else {
          await f.page.evaluate(() => localStorage.removeItem('bulk-routine-log-v1'));
        }
        await card.getByText(/최근 운동·체형 기록이 없어/).waitFor({timeout:7000});
        await checkOwnerLayout(card,width,rollsOver?'empty-rollover':'empty-delete');
        assert.deepEqual(f.fileState(),published);
        assert.equal(mediaRequests(f.google).length,1);
        const resumedDay = rollsOver ? '2026-12-08' : '2026-12-07';
        await seedOwnerRecord(f.page,resumedDay,'Synthetic resumed press');
        await card.getByText('동기화 완료',{exact:true}).waitFor();
        assert.equal(f.sent.length,2);
        assert.equal(mediaRequests(f.google).length,2);
        assert.equal(f.fileState().id,published.id);
        assert(f.sent[1].days.some(day=>day.date===resumedDay && day.workoutSets.some(set=>set.name==='Synthetic resumed press')));
        assert.equal(sha(f.fileState().body),f.fileState().sha256);
        await f.page.evaluate(records => localStorage.setItem('bulk-routine-log-v1',records),records);
        // The previous browser holds the pre-transfer revision and must not overwrite it.
        await f.page.evaluate(({checksum}) => {
          const old = JSON.parse(localStorage.getItem(GeunLogDrive.key));
          localStorage.setItem(GeunLogDrive.key, JSON.stringify({...old, etag:'"4"',
            remoteVersion:'4', checksum, epoch:'previous-browser-binding'}));
        }, {checksum:sha('prior analysis')});
        card = await openOwner(f.page);
        await connectOwner(card);
        await card.getByText(/파일이 외부에서 바뀌었어요/).waitFor();
        assert.equal(f.sent.length,2);
      }
    }
    if (outcome !== 'success') assert.deepEqual(f.sent,[]);
    if (outcome !== 'success' && outcome !== 'conflict' && outcome !== 'binding-change') {
      assert.equal(await f.page.evaluate(() => localStorage.getItem(GeunLogDrive.key)),null);
    }
    assert.deepEqual(f.counts,{creates:0,reserves:0});
    assert.equal(await f.page.evaluate(() => localStorage.getItem('bulk-routine-log-v1')),records);
    assert.deepEqual(f.errors,[]);
    console.log('PASS automatic installed app reconnect '+width+'px '+outcome+' (file ID, consent, record preservation)');
    if (outcome==='success') console.log('PASS '+width+'px '+(rollsOver?'KST midnight rollover':'record deletion')+' blocks upload, preserves file ID/body/SHA-256 and resumes on a newly saved workout');
  } finally { await f.context.close(); }
}

// Real app; all data and network access isolated. A genuine v193 page
// exercises revocation and cross-version stop markers, not a replacement UI.
async function exerciseNoteConsent(browser, width) {
  const f = await fixture(browser,width,'owner-v2');
  const date='2026-12-07', stamp='2026-12-07T03:00:00Z';
  const note='합성 메모: 외식\n정확한 칼로리 모름', replacement='합성 메모: 수정';
  const rows=[
    {id:'body-one',at:date+'T08:00',weight:80,waist:87,note,createdAt:stamp,updatedAt:stamp},
    {id:'body-two',at:date+'T08:00',weight:81,note:'두 번째 합성 메모',createdAt:stamp,updatedAt:stamp},
    {id:'body-three',at:date+'T09:00',weight:82,note:'',createdAt:stamp,updatedAt:stamp},
    {id:'body-four',at:date+'T10:00',muscle:40,note:'체성분 전용 메모',createdAt:stamp,updatedAt:stamp}
  ];
  const log=(name,w)=>JSON.stringify([{date,dayKey:'mon',entries:[{id:name,n:name,m:'가슴',w:String(w),reps:'8',note:'전송 금지 운동 메모'}]}]);
  const bodyKey='geunlog-body-v1', logKey='bulk-routine-log-v1', otherKey=logKey+'::별도';
  const bindingKey='geunlog-drive-binding-v1', nk='geunlog-drive-measurement-notes-v1:'+fixtureId, stop='geunlog-drive-stopped-v1';
  const seedBody=records=>f.page.evaluate(({bodyKey,records})=>localStorage.setItem(bodyKey,JSON.stringify({version:1,baseline:null,records})),{bodyKey,records});
  const latest=()=>f.sent.at(-1), day=data=>data.days.find(d=>d.date===date);
  const noteFields=data=>data?day(data).bodyMeasurements.map(row=>row.note):[];
  const workouts=data=>day(data).workoutSets.map(row=>row.name);
  async function waitWire(predicate) {
    for(let i=0;i<60;i++){
      if(latest()&&predicate(latest()))return;
      await f.page.waitForTimeout(200);
    }
    assert(latest()&&predicate(latest()),'expected synthetic wire payload');
  }
  const legacyPage=async()=>{const p=await f.context.newPage();await p.clock.setFixedTime(new Date(stamp));
    await p.goto(origin+path+'?legacy=1');await p.locator('#btnSettings').click();return p;};
  try {
    f.seedExisting();await f.page.clock.setFixedTime(new Date(stamp));
    let card=await openOwner(f.page);
    await f.page.evaluate(({date,logKey,otherKey,one,two})=>{
      localStorage.setItem('bulk-routine-profiles-v1',JSON.stringify(['기본','별도']));
      localStorage.setItem(logKey,one);localStorage.setItem(otherKey,two);
    },{date,logKey,otherKey,one:log('Target press',32),two:log('Other private press',77)});
    await seedBody(rows);
    card=await openOwner(f.page);
    assert.equal(await card.locator('[data-drive-notes], .drive-measurement-notes').count(),0);
    const general=card.locator('[data-drive-status]');
    const done=()=>general.getByText('동기화 완료',{exact:true}).waitFor();
    const scope=card.getByRole('button',{name:'변경 범위에 동의',exact:true});
    const agree=async()=>{await scope.click();await waitWire(data=>noteFields(data).includes('두 번째 합성 메모'));await done();assert(!await scope.isVisible());};
    if(width===390){
      // v193 user who never opted into notes. Preserve epoch / file and old scope.
      await f.page.evaluate(({id,fileId,checksum,bindingKey,nk})=>{
        const binding={version:1,id,fileId,enrollment:'owner-v1',epoch:'v193-epoch',plan:'기본',
          planList:localStorage.getItem('bulk-routine-profiles-v1'),accountId:'fixture-owner',ready:true,
          parent:'fixture-root',remoteVersion:'4',etag:'"4"',checksum};
        localStorage.setItem(bindingKey,JSON.stringify(binding));
        localStorage.setItem(nk,JSON.stringify({enabled:false,status:'clean',revision:'legacy-off',
          id,accountId:binding.accountId,epoch:binding.epoch,plan:binding.plan,planList:binding.planList}));
      },{id:fixtureBinding,fileId:fixtureId,checksum:sha('prior analysis'),bindingKey,nk});
      card=await openOwner(f.page);await connectOwner(card);await done();
      assert.deepEqual(noteFields(latest()),[undefined,undefined,undefined]);
      await scope.waitFor();await checkOwnerLayout(card,width,'v194-scope-pending');
      const before=f.fileState();await scope.focus();assert.deepEqual(f.fileState(),before);
      await scope.press('Enter');await waitWire(data=>noteFields(data).includes(note));await done();
      assert.equal(await f.page.evaluate(key=>JSON.parse(localStorage.getItem(key)).epoch,bindingKey),'v193-epoch');
      assert(!await scope.isVisible());
    } else {
      await connectOwner(card);await general.getByText('전송 동의 필요',{exact:true}).waitFor();
      assert.deepEqual(f.sent,[]);assert.match(await card.locator('[data-drive-transfer-notice]').textContent(),/체형 측정 메모 원문/);
      await checkOwnerLayout(card,width,'v194-general-consent');
      await card.getByRole('button',{name:/동기화 ON/}).click();await done();
      assert(!await scope.isVisible()); // no extra acknowledgement for a new connection
    }
    await checkOwnerLayout(card,width,'v194-synced');
    const first=f.fileState(), bound=await f.page.evaluate(k=>JSON.parse(localStorage.getItem(k)),bindingKey);
    assert.deepEqual(noteFields(latest()),[note,'두 번째 합성 메모',undefined]);
    assert(!JSON.stringify(latest()).includes('체성분 전용 메모'));
    assert(!JSON.stringify(latest()).includes('전송 금지 운동 메모'));
    assert.deepEqual(workouts(latest()),['Target press']);
    // Pause remote metadata before dispatch and switch the actual UI plan.
    const gate=f.pauseMetadata();
    await card.getByRole('button',{name:'지금 동기화'}).click();
    try {
      await Promise.race([gate.started,f.page.waitForTimeout(7000).then(()=>{throw Error('metadata did not start');})]);
      await f.page.locator('.profile-select[data-name="별도"]').click();
      await f.page.locator('.profile-select[data-name="별도"][aria-pressed=true]').waitFor();
      await f.page.evaluate(({key,value})=>localStorage.setItem(key,value),{key:logKey,value:log('Target updated',34)});
    } finally {gate.release();}
    await waitWire(data=>workouts(data).includes('Target updated'));await done();
    assert.deepEqual(workouts(latest()),['Target updated']);
    assert.equal(await card.locator('[data-drive-plan]').textContent(),'동기화 대상: 기본');
    assert.equal(await f.page.evaluate(k=>localStorage.getItem(k),stop),null);
    assert.equal((await f.page.evaluate(k=>JSON.parse(localStorage.getItem(k)),bindingKey)).epoch,bound.epoch);
    await checkOwnerLayout(card,width,'v194-other-plan');
    const noOther=f.fileState();
    await f.page.evaluate(({key,value})=>localStorage.setItem(key,value),{key:otherKey,value:log('Other updated',99)});
    await f.page.waitForTimeout(2600);
    assert.deepEqual(f.fileState(),noOther);
    // Manual analysis export is still the selected UI plan (not the Drive target).
    const download=f.page.waitForEvent('download');
    await f.page.locator('#btnAnalysisExport').click();
    const manual=JSON.parse(fs.readFileSync(await (await download).path(),'utf8'));
    assert.equal(manual.activePlan,'별도');assert(day(manual).workoutSets.some(set=>set.name==='Other updated'));
    // Shared body changes keep the bound workout records and update/deletion of notes.
    await seedBody(rows.map(row=>row.id==='body-one'?{...row,note:replacement}:row));
    await waitWire(data=>noteFields(data).includes(replacement));
    await seedBody(rows.map(row=>row.id==='body-one'?{...row,note:''}:row));
    await waitWire(data=>noteFields(data)[0]===undefined&&noteFields(data)[1]==='두 번째 합성 메모');
    assert.deepEqual(workouts(latest()),['Target updated']);await done();
    // Reauthentication while another plan is selected must keep the prior target.
    card=await openOwner(f.page);await general.getByText('재인증 필요',{exact:true}).waitFor();
    await connectOwner(card);await done();assert.equal(await card.locator('[data-drive-plan]').textContent(),'동기화 대상: 기본');
    assert(!await scope.isVisible());
    if(width===390){
      const priorNoteBody=latest(), previous=f.fileState();
      const oldPage=await legacyPage(), oldCard=oldPage.locator('#driveSyncSettings');
      const checkbox=oldCard.getByRole('checkbox',{name:'체형 측정 메모 포함'});
      assert(await checkbox.isChecked());
      await f.context.setOffline(true);await general.getByText(/오프라인/).waitFor();
      await checkbox.click();await oldCard.locator('[data-drive-notes-status]').getByText(/메모 제거 대기/).waitFor();
      assert.deepEqual(f.fileState(),previous);await checkOwnerLayout(card,width,'v194-offline');
      await f.page.clock.setFixedTime(new Date('2026-12-07T04:02:00Z'));await oldPage.close();
      await f.context.setOffline(false);await general.getByText('재인증 필요',{exact:true}).waitFor();
      await card.getByRole('button',{name:'Google 계정 선택',exact:true}).click();
      await waitWire(data=>noteFields(data).every(n=>n===undefined));await done();await scope.waitFor();
      assert.equal(f.fileState().id,first.id);
      const comparable=data=>{const {exportedAt,transferId,...body}=structuredClone(data);
        for(const d of body.days)for(const r of d.bodyMeasurements)delete r.note;return body;};
      assert.deepEqual(comparable(priorNoteBody),comparable(latest()));
      fs.writeFileSync('test-results/drive-measurement-notes-on.json',JSON.stringify(priorNoteBody,null,2));
      fs.writeFileSync('test-results/drive-measurement-notes-off.json',JSON.stringify(latest(),null,2));
      await agree();
      // A real old tab revokes during a delayed read; 412 and old-scope cleanup remain safe.
      let old=await legacyPage(), oldToggle=old.locator('#driveSyncSettings').getByRole('checkbox',{name:'체형 측정 메모 포함'});
      const boundary=f.sent.length, delayed=f.pauseMetadata();
      await card.getByRole('button',{name:'지금 동기화'}).click();
      try {
        await Promise.race([delayed.started,f.page.waitForTimeout(7000).then(()=>{throw Error('metadata did not start');})]);
        await oldToggle.click();
        await old.locator('[data-drive-notes-status]').getByText(/메모 제거 대기/).waitFor();
      } finally {delayed.release();}
      await waitWire(data=>noteFields(data).every(n=>n===undefined));await done();
      assert(f.sent.slice(boundary).every(data=>noteFields(data).every(n=>n===undefined)));
      await old.close();
      await agree();
      old=await legacyPage();oldToggle=old.locator('#driveSyncSettings').getByRole('checkbox',{name:'체형 측정 메모 포함'});
      const conflict=f.fileState();f.rejectWriteOnce();await oldToggle.click();
      await old.locator('[data-drive-notes-status]').getByText(/메모 제거 대기/).waitFor();await old.close();
      await general.getByText(/파일이 외부에서 바뀌었어요/).waitFor();
      assert.deepEqual(f.fileState(),conflict);
      await card.getByRole('button',{name:'Google 계정 선택',exact:true}).click();
      await waitWire(data=>noteFields(data).every(n=>n===undefined));await done();await agree();
      // Empty target, even when another plan has records, must preserve the remote file.
      old=await legacyPage();oldToggle=old.locator('#driveSyncSettings').getByRole('checkbox',{name:'체형 측정 메모 포함'});
      await f.page.evaluate(({bodyKey,logKey})=>{localStorage.removeItem(bodyKey);localStorage.removeItem(logKey);},{bodyKey,logKey});
      await general.getByText(/최근 운동·체형 기록이 없어/).waitFor();
      const empty=f.fileState();await oldToggle.click();
      await old.locator('[data-drive-notes-status]').getByText(/메모 제거 대기/).waitFor();await old.close();
      await general.getByText(/최근 운동·체형 기록이 없어/).waitFor();assert.deepEqual(f.fileState(),empty);
      await seedBody(rows);await f.page.evaluate(({key,value})=>localStorage.setItem(key,value),{key:logKey,value:log('Target updated',34)});
      await waitWire(data=>noteFields(data).every(n=>n===undefined));await done();
      await agree();
      // Explicit OFF retains the marker; only general consent on reconnect enables notes.
      await card.getByRole('button',{name:'자동 동기화 끄기'}).click();await general.getByText('꺼짐',{exact:true}).waitFor();
      await card.getByRole('button',{name:'Google 계정 선택',exact:true}).click();
      await general.getByText('전송 동의 필요',{exact:true}).waitFor();
      await card.getByRole('button',{name:/동기화 ON/}).click();await done();
      assert(!await scope.isVisible());assert.equal(await card.locator('[data-drive-plan]').textContent(),'동기화 대상: 기본');
      // A v193 open tab observes ACTIVE_PROFILE_KEY changes and may still revoke.
      old=await legacyPage();
      await f.page.locator('.profile-select[data-name="기본"]').click();
      await general.getByText('꺼짐',{exact:true}).waitFor();
      const stopped=await f.page.evaluate(k=>localStorage.getItem(k),stop);
      assert(stopped);await old.close();
      // No auto resurrect on a subsequent view switch.
      await f.page.locator('.profile-select[data-name="별도"]').click();
      await general.getByText('꺼짐',{exact:true}).waitFor();
      assert.equal(await f.page.evaluate(k=>localStorage.getItem(k),stop),stopped);
    }
    assert.equal(f.fileState().id,first.id);assert.equal(sha(f.fileState().body),f.fileState().sha256);
    assert(f.sent.every(data=>workouts(data).every(name=>!name.startsWith('Other'))));
    assert.deepEqual(f.counts,{creates:0,reserves:0});assert.deepEqual(f.errors,[]);
    const original=await f.page.evaluate(({logKey,otherKey})=>[localStorage.getItem(logKey),localStorage.getItem(otherKey)],{logKey,otherKey});
    assert.equal(original[0],log('Target updated',34));assert.equal(original[1],log('Other updated',99));
    if(width===320){
      const beforeDelete=f.fileState();
      await f.page.locator('.btn-hist-del[data-name="기본"]').click();
      await f.page.locator('dialog .confirm-destructive').click();
      await f.page.locator('.profile-select[data-name="기본"]').waitFor({state:'detached'});
      await f.page.waitForFunction(()=>!!localStorage.getItem('geunlog-drive-invalid-binding-v1'));
      assert.equal(await f.page.evaluate(k=>localStorage.getItem(k),otherKey),log('Other updated',99));
      await f.page.waitForTimeout(1200);assert.deepEqual(f.fileState(),beforeDelete);
    }
    console.log('PASS '+width+'px v194 general consent, fixed target during view switch and delayed read, manual export, notes edit/delete, reauth and source preservation');
    if(width===390)console.log('PASS v193 old scope migration, actual old tab revocation/offline/412/empty window, explicit OFF/reconnect and old-tab stop marker');
  } catch(error) {
    await f.page.locator('#driveSyncSettings').screenshot({path:'test-results/drive-v194-failure-'+width+'.png'}).catch(()=>{});
    console.error('v194 browser state',await f.page.locator('[data-drive-status]').textContent().catch(()=>''),
      'writes:',f.sent.length,'media requests:',mediaRequests(f.google).length);
    throw error;
  } finally {await f.context.close();}
}

async function existingV192Connection(browser) {
  const f=await fixture(browser,390,'owner-v2');
  try {
    f.seedExisting();
    await f.page.clock.setFixedTime(new Date('2026-12-07T03:00:00Z'));
    let card=await openOwner(f.page);
    const stored=await f.page.evaluate(({id,fileId,permit,checksum})=>{
      const binding={version:1,id,fileId,ownerPermit:permit,epoch:'v192-epoch',plan:'기본',
        planList:localStorage.getItem('bulk-routine-profiles-v1'),accountId:'fixture-owner',ready:true,
        parent:'fixture-root',remoteVersion:'4',etag:'"4"',checksum};
      const notes={enabled:true,status:'sent',revision:'v192-note-revision',id,accountId:binding.accountId,
        epoch:binding.epoch,plan:binding.plan,planList:binding.planList};
      const values={[GeunLogDrive.key]:JSON.stringify(binding),[GeunLogDrive.notesKey+fileId]:JSON.stringify(notes)};
      for(const [key,value] of Object.entries(values))localStorage.setItem(key,value);
      return values;
    },{id:fixtureBinding,fileId:fixtureId,permit:invite,checksum:sha('prior analysis')});
    card=await openOwner(f.page);
    await card.getByText('재인증 필요',{exact:true}).waitFor();
    assert.equal(await card.locator('[data-drive-notes]').count(),0);
    assert(!await card.getByRole('button',{name:'변경 범위에 동의'}).isVisible());
    assert(!await card.locator('[data-drive-reconnect]').isVisible());
    assert.deepEqual(await f.page.evaluate(keys=>Object.fromEntries(keys.map(key=>[key,localStorage.getItem(key)])),Object.keys(stored)),stored);
    assert.deepEqual(f.google,[]);
    await connectOwner(card);
    await card.getByText(/최근 운동·체형 기록이 없어/).waitFor();
    assert.equal(await card.locator('[data-drive-notes]').count(),0);
    assert(!await card.getByRole('button',{name:'변경 범위에 동의'}).isVisible());
    assert.deepEqual(await f.page.evaluate(keys=>Object.fromEntries(keys.map(key=>[key,localStorage.getItem(key)])),Object.keys(stored)),stored);
    assert.deepEqual(f.sent,[]);
    assert.deepEqual(f.counts,{creates:0,reserves:0});
    assert.deepEqual(f.errors,[]);
    console.log('PASS v192 existing owner connection and note consent survive v194 automatic path without reset or upload');
  } finally {await f.context.close();}
}

async function main() {
  const browser = await chromium.launch(process.env.PILOT_CHROMIUM ? {executablePath:process.env.PILOT_CHROMIUM} : {});
  try {
    for (const width of [320,390]) {
      const f = await fixture(browser,width,width === 320 ? 'ok' : 'v2');
      try {
        if (width === 390) await f.seedV188();
        let card = await open(f.page);
        assert.equal(await card.isVisible(),false);
        assert(await f.page.evaluate(async () => Boolean(await GeunLogDrive.production())));
        card = await open(f.page,'ab'.repeat(24));
        assert.equal(await card.isVisible(),false);
        assert.deepEqual(f.google,[]);
        card = await open(f.page,invite);
        await card.waitFor();
        assert.equal(new URL(f.page.url()).hash,'');
        assert.deepEqual(f.google,[]);
        await card.screenshot({path:'test-results/drive-pilot-ready-'+width+'.png'});
        const analysisKey = await f.page.evaluate(() => {
          localStorage.setItem('geunlog-body-v1',JSON.stringify({note:'NEVER SEND'}));
          return localStorage.getItem('geunlog-body-v1');
        });
        await signIn(card);
        assert.deepEqual(f.counts,{creates:0,reserves:0});
        await card.getByRole('button',{name:'합성 파일 시험 실행'}).click();
        await card.getByText(width === 320 ? /통과.*v3 응답 헤더/ : /통과.*v2 파일 메타데이터/).waitFor();
        await card.screenshot({path:'test-results/drive-pilot-success-'+width+'.png'});
        assert.equal(await f.page.evaluate(() => localStorage.getItem('geunlog-body-v1')),analysisKey);
        assert.deepEqual(f.sent,[1,2].map(version=>({format:'geunlog-drive-pilot',synthetic:true,version})));
        card = await open(f.page,invite);
        await signIn(card);
        await card.getByRole('button',{name:'합성 파일 시험 실행'}).click();
        await card.getByText(/통과 · 비공개 파일/).waitFor();
        assert.deepEqual(f.counts,width === 320 ? {creates:1,reserves:1} : {creates:0,reserves:0});
        assert.deepEqual(f.errors,[]);
        assert(await f.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        console.log('PASS '+width+'px real app pilot, normal OFF, invite removed, consent, synthetic only, 412, one ID after reload');
      } finally { await f.context.close(); }
    }
    for (const [mode,message,writes] of [
      ['account',/등록된 시험 Google 계정을 선택/,0], ['acl',/소유권 또는 비공개 권한/,0],
      ['etag',/강한 ETag를 읽지 못했습니다/,0], ['weak',/강한 ETag를 읽지 못했습니다/,0],
      ['version',/다른 파일 버전/,0], ['v2-denied',/메타데이터 조회가.*거절/,0],
      ['checksum',/SHA-256이 시험 내용과 다릅니다/,1],
      ['stale',/이전 쓰기 요청을 거부하지/,3], ['v2-stale',/이전 쓰기 요청을 거부하지/,3],
      ['stale-mutated',/파일 변경 충돌/,2]
    ]) {
      const f = await fixture(browser,390,mode);
      try {
        const card = await open(f.page,invite);
        await signIn(card);
        if (mode !== 'account') await card.getByRole('button',{name:'합성 파일 시험 실행'}).click();
        await card.getByText(message).waitFor();
        if (mode === 'account') assert.deepEqual(f.counts,{creates:0,reserves:0});
        assert.equal(f.sent.length,writes);
        assert.deepEqual(f.errors,[]);
        console.log('PASS pilot blocks '+mode);
      } finally { await f.context.close(); }
    }
    for (const width of [320,390]) {
      const f = await fixture(browser,width,'owner-v2');
      try {
        f.seedExisting();
        await f.page.clock.setFixedTime(new Date('2026-12-07T03:00:00Z'));
        let card = await openOwner(f.page,'ab'.repeat(24));
        assert(await card.locator('[data-drive-connect]').isEnabled());
        assert(await card.locator('[data-drive-connect]').isVisible());
        assert.deepEqual(f.google,[]);
        card = await openOwner(f.page,invite);
        assert.equal(new URL(f.page.url()).hash,'');
        assert.deepEqual(f.google,[]);
        await checkOwnerLayout(card,width,'off');
        await f.page.evaluate(() => {
          localStorage.setItem('bulk-routine-log-v1', JSON.stringify([{date:'2026-12-07',dayKey:'mon',entries:[
            {id:'owner-demo',n:'Synthetic press',m:'가슴',w:'20',reps:'10',note:'DO NOT SEND'}]}]));
        });
        await f.page.reload();
        card = await openOwner(f.page,invite);
        await connectOwner(card);
        await card.getByText('전송 동의 필요',{exact:true}).waitFor();
        assert.equal(f.sent.length,0);
        assert.deepEqual(f.counts,{creates:0,reserves:0});
        assert.equal(await f.page.evaluate(() => localStorage.getItem(GeunLogDrive.key)),null);
        await checkOwnerLayout(card,width,'consent');
        await card.getByRole('button',{name:/동기화 ON/}).click();
        await card.getByText('동기화 완료',{exact:true}).waitFor();
        assert.match(await card.getByRole('link',{name:'Drive 파일 열기'}).getAttribute('href'),/fixture_pilot_file_id$/);
        await checkOwnerLayout(card,width,'synced');
        assert.equal(f.sent[0].days.length,28);
        assert(f.sent[0].days.some(day=>day.workoutSets.some(set=>set.name==='Synthetic press')));
        assert(!JSON.stringify(f.sent[0]).includes('DO NOT SEND'));
        assert.deepEqual(f.counts,{creates:0,reserves:0});
        const persisted=await f.page.evaluate(() => localStorage.getItem(GeunLogDrive.key));
        assert(!persisted.includes('synthetic-token'));
        await f.context.setOffline(true);
        await card.getByText(/오프라인 · 로컬에만 저장됨/).waitFor();
        await checkOwnerLayout(card,width,'offline');
        await f.context.setOffline(false);
        card = await openOwner(f.page);
        await card.getByText('재인증 필요',{exact:true}).waitFor();
        await connectOwner(card);
        await card.getByText('동기화 완료',{exact:true}).waitFor();
        assert.equal(f.sent.length,1);
        assert.deepEqual(f.counts,{creates:0,reserves:0});
        await card.getByRole('button',{name:'자동 동기화 끄기'}).click();
        await card.getByText('꺼짐',{exact:true}).waitFor();
        await f.page.evaluate(() => localStorage.removeItem('bulk-routine-log-v1'));
        await f.page.waitForTimeout(2500); // Let the app's visible-tab source check run after OFF.
        assert.equal(f.sent.length,1);
        await card.getByRole('button',{name:'Google 계정 선택',exact:true}).click();
        await card.getByText('전송 동의 필요',{exact:true}).waitFor();
        assert.equal(f.sent.length,1);
        assert.deepEqual(f.errors,[]);
        assert(await f.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        console.log('PASS owner '+width+'px: explicit consent, v2 PUT, 28-day whitelist, token memory, same ID, hash dedupe and OFF');
      } finally {await f.context.close();}
    }
    for(const [mode,message] of [
      ['owner-wrong',/연결한 계정과 플랜/], ['owner-duplicate',/파일 또는 권한 확인/],
      ['owner-acl',/파일 또는 권한 확인/], ['owner-version',/파일이 외부에서 바뀌었어요/],
      ['owner-race',/파일이 외부에서 바뀌었어요/]
    ]) {
      const f=await fixture(browser,390,mode);
      try {
        f.seedExisting();
        await f.page.clock.setFixedTime(new Date('2026-12-07T03:00:00Z'));
        const card=await openOwner(f.page,invite);
        if (mode==='owner-race') await seedOwnerRecord(f.page,'2026-12-07','Synthetic ETag test');
        await connectOwner(card);
        if(mode==='owner-race') await card.getByRole('button',{name:/동기화 ON/}).click();
        await card.getByText(message).waitFor();
        if(['owner-wrong','owner-duplicate'].includes(mode)) assert.deepEqual(f.counts,{creates:0,reserves:0});
        assert.deepEqual(f.sent,[]);
        console.log('PASS blocks '+mode+' before any content is committed');
      } finally {await f.context.close();}
    }
    for (const width of [320,390]) {
      const f=await fixture(browser,width,'owner-race');
      try {
        f.seedExisting();
        await f.page.clock.setFixedTime(new Date('2026-12-07T03:00:00Z'));
        const card=await openOwner(f.page,invite);
        await seedOwnerRecord(f.page,'2026-12-07','Synthetic ETag test');
        await connectOwner(card);
        await card.getByRole('button',{name:/동기화 ON/}).click();
        await card.getByText(/파일이 외부에서 바뀌었어요/).waitFor();
        await checkOwnerLayout(card,width,'error');
        assert.deepEqual(f.sent,[]);
      } finally {await f.context.close();}
    }
    for (const width of [320,390]) await reconnectInstalledApp(browser,width,'owner-v2','success');
    for (const [mode,outcome] of [['owner-missing','missing'],['owner-duplicate','duplicate'],['owner-paginated','paginated'],
      ['owner-incomplete','incomplete'],['owner-acl','acl'],['owner-wrong','wrong'],['owner-wrong-id','wrong-id'],['owner-wrong-file','wrong-file'],
      ['owner-wrong-binding','wrong-binding'],['owner-no-binding','no-binding'],['owner-v2','conflict'],['owner-v2','binding-change'],['owner-v2','empty']]) {
      await reconnectInstalledApp(browser,390,mode,outcome);
    }
    for (const width of [320,390]) await exerciseNoteConsent(browser,width);
    await existingV192Connection(browser);
  } finally { await browser.close(); }
}
fs.mkdirSync('test-results',{recursive:true});
main().catch(error=>{console.error(error);process.exitCode=1;});
