const assert = require('node:assert/strict');
const fs = require('node:fs');
const {createHash} = require('node:crypto');
const {chromium} = require('playwright');

const origin = 'http://localhost:8765';
const path = '/workout-app/';
const invite = '12'.repeat(24);
const sha = text => createHash('sha256').update(text).digest('hex');
const config = {origin, clientId:'fixture', inviteHash:sha(invite), accountHash:sha(invite + ':owner@example.test')};
const scope = 'https://www.googleapis.com/auth/drive.file';
const fixtureScript = `window.google = {accounts: {oauth2: {initTokenClient: request => ({
  requestAccessToken: () => request.callback({access_token:'synthetic-token', expires_in:3600, scope:${JSON.stringify(scope)}})
})}}};`;
const supported = new Set(['index.html','app.js','drive-sync.js','style.css','manifest.webmanifest','icon-192.png','icon-512.png']);

async function fixture(browser, width, mode) {
  const context = await browser.newContext({viewport:{width,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
  const errors = [], google = [], sent = [];
  let remote, creates = 0, reserves = 0, version = 0;
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin === origin) {
      const asset = url.pathname.split('/').at(-1) || 'index.html';
      if (!supported.has(asset)) return route.fulfill({status:404});
      let body = fs.readFileSync(asset);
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
      'access-control-allow-methods':'GET, POST, PATCH, OPTIONS',
      'access-control-allow-headers':'Authorization, Content-Type, If-Match'};
    const etag = () => '"' + version + '"';
    const reply = (json,status=200) => route.fulfill({status,json,headers:{...headers,...(mode === 'etag' ? {} : {etag:etag()})}});
    if (method === 'OPTIONS') return route.fulfill({status:204,headers});
    if (url.pathname.endsWith('/about')) return reply({user:{permissionId:'fixture-owner',emailAddress:mode === 'account' ? 'other@example.test' : 'owner@example.test'}});
    if (url.pathname.endsWith('/generateIds')) { reserves++; return reply({ids:['fixture_pilot_file_id']}); }
    if (url.pathname.endsWith('/permissions')) {
      const permissions = [{id:'fixture-owner',role:'owner',type:'user'}];
      if (mode === 'acl') permissions.push({id:'other',role:'reader',type:'user'});
      return reply({permissions});
    }
    if (method === 'POST') {
      creates++;
      remote = {...request.postDataJSON(),ownedByMe:true,shared:false,trashed:false,owners:[{permissionId:'fixture-owner'}],
        parents:['fixture-root'],capabilities:{canEdit:true}};
      return reply({id:remote.id});
    }
    if (method === 'PATCH') {
      if (request.headers()['if-match'] !== etag() && mode !== 'stale') return reply({},412);
      version++;
      const body = request.postData();
      sent.push(JSON.parse(body));
      remote.sha256Checksum = sha(body);
      return reply(remote);
    }
    return reply(remote ?? {},remote ? 200 : 404);
  });
  const page = await context.newPage();
  page.on('pageerror',error => errors.push(error.message));
  return {context,page,google,sent,errors,get counts(){return {creates,reserves};}};
}
let navigation = 0;
async function open(page, key) {
  await page.goto(origin + path + '?fixture=' + (++navigation) + (key ? '#drive-pilot=' + key : ''));
  await page.locator('#btnSettings').click();
  return page.locator('#drivePilotSettings');
}
async function signIn(card) {
  await card.getByRole('button',{name:'연결 준비'}).click();
  await card.getByRole('button',{name:'시험 Google 계정 선택'}).click();
}
async function main() {
  const browser = await chromium.launch(process.env.PILOT_CHROMIUM ? {executablePath:process.env.PILOT_CHROMIUM} : {});
  try {
    for (const width of [320,390]) {
      const f = await fixture(browser,width,'ok');
      try {
        let card = await open(f.page);
        assert.equal(await card.isVisible(),false);
        assert.equal(await f.page.evaluate(() => GeunLogDrive.production()),null);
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
        await card.getByText(/통과 · 비공개 파일/).waitFor();
        await card.screenshot({path:'test-results/drive-pilot-success-'+width+'.png'});
        assert.equal(await f.page.evaluate(() => localStorage.getItem('geunlog-body-v1')),analysisKey);
        assert.deepEqual(f.sent,[1,2].map(version=>({format:'geunlog-drive-pilot',synthetic:true,version})));
        card = await open(f.page,invite);
        await signIn(card);
        await card.getByRole('button',{name:'합성 파일 시험 실행'}).click();
        await card.getByText(/통과 · 비공개 파일/).waitFor();
        assert.deepEqual(f.counts,{creates:1,reserves:1});
        assert.deepEqual(f.errors,[]);
        assert(await f.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        console.log('PASS '+width+'px real app pilot, normal OFF, invite removed, consent, synthetic only, 412, one ID after reload');
      } finally { await f.context.close(); }
    }
    for (const [mode,message] of Object.entries({account:/등록된 시험 Google 계정을 선택/,etag:/ETag 또는 저장 내용/,acl:/소유권 또는 비공개 권한/,stale:/이전 쓰기 요청을 거부하지/})) {
      const f = await fixture(browser,390,mode);
      try {
        const card = await open(f.page,invite);
        await signIn(card);
        if (mode !== 'account') await card.getByRole('button',{name:'합성 파일 시험 실행'}).click();
        await card.getByText(message).waitFor();
        if (mode === 'account') assert.deepEqual(f.counts,{creates:0,reserves:0});
        if (mode !== 'stale') assert.deepEqual(f.sent,[]);
        assert.deepEqual(f.errors,[]);
        console.log('PASS pilot blocks '+mode);
      } finally { await f.context.close(); }
    }
  } finally { await browser.close(); }
}
fs.mkdirSync('test-results',{recursive:true});
main().catch(error=>{console.error(error);process.exitCode=1;});
