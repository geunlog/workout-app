const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const {chromium} = require('playwright');
const output = 'test-results';
fs.mkdirSync(output,{recursive:true});
const testIntegration = `{
  identity: async () => ({value:'only-synthetic',expires:Date.now()+3600000}),
  drive: {
    account: async()=>({id:'test-account',label:'동기화 예시 계정'}),
    reserve: async()=>'local-fixture',
    create: async(binding)=>{
      window.fixtureRemote={id:binding.fileId,name:GeunLogDrive.fileName,mimeType:'application/json',
        appProperties:{geunlogBinding:binding.id},ownedByMe:true,shared:false,trashed:false,
        capabilities:{canEdit:true},owners:[{permissionId:'test-account'}],parents:['test-root'],version:'1'};
    },
    read: async()=>window.fixtureRemote ? {body:structuredClone(window.fixtureRemote),etag:'"'+window.fixtureRemote.version+'"'} : null,
    permissions: async()=>[{role:'owner',type:'user',id:'test-account'}],
    update: async(id,etag,wire)=>{
      if(window.fixtureError)throw Object.assign(new Error('mock conflict'),{driveCode:'race'});
      const response=window.fixtureRemote;
      if (etag !== '"'+response.version+'"')throw Error('stale mock version');
      const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(wire));
      response.sha256Checksum=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
      response.version=String(Number(response.version)+1);
      window.fixtureSends=(window.fixtureSends || []).concat(wire);
      return {etag:'"'+response.version+'"',body:structuredClone(response)};
    }
  }
}`;
const server=http.createServer((req,res)=>{
  const url=new URL(req.url,'http://localhost');
  const preview=url.pathname.startsWith('/fixture/');
  const file=url.pathname.split('/').at(-1)||'index.html';
  if(!['index.html','app.js','drive-sync.js','style.css','manifest.webmanifest','icon-192.png','icon-512.png'].includes(file)){
    res.writeHead(404).end();return;
  }
  let bytes=fs.readFileSync(file);
  if(preview&&file==='app.js'){
    const source=bytes.toString();
    const patched=source.replace('GeunLogDrive.production(setup)',testIntegration);
    assert.notEqual(patched,source);
    bytes=patched;
  }
  res.setHeader('Content-Type',{html:'text/html',js:'text/javascript',css:'text/css'}[file.split('.').at(-1)]||'application/octet-stream');
  res.end(bytes);
});
(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  const browser=await chromium.launch();
  try{
    for(const width of [320,390]){
      const context=await browser.newContext({viewport:{width,height:844},isMobile:true,hasTouch:true,
        timezoneId:'Asia/Seoul',serviceWorkers:'block',acceptDownloads:true});
      const forbidden=[], errors=[];
      await context.route('**/*', route=>{
        if(new URL(route.request().url()).origin===origin)return route.continue();
        if(['accounts.google.com','www.googleapis.com','drive.googleapis.com','drive.google.com'].includes(new URL(route.request().url()).hostname))forbidden.push(route.request().url());
        return route.abort();
      });
      try{
        const page=await context.newPage();
        page.on('pageerror',e=>errors.push(e.message));
        await page.clock.setFixedTime(new Date('2026-12-04T03:00:00Z'));
        await page.goto(origin+'/');
        await page.locator('#btnSettings').click();
        const card=page.locator('#driveSyncSettings'), status=card.locator('[data-drive-status]');
        assert(await card.locator('[data-drive-connect]').isDisabled());
        assert.equal(await card.locator('[data-drive-connect]').isVisible(),false);
        assert.equal(await page.evaluate(()=>localStorage.getItem('geunlog-drive-binding-v1')),null);
        await card.screenshot({path:output+'/drive-off-'+width+'.png'});
        const download=page.waitForEvent('download');
        await page.locator('#btnAnalysisExport').click();
        assert((await download).suggestedFilename().startsWith('geunlog-analysis'));
        await page.goto(origin+'/fixture/');
        await page.evaluate(() => localStorage.setItem('bulk-routine-log-v1', JSON.stringify([{
          date:'2026-12-04',dayKey:'fri',entries:[{id:'fixture-press',n:'Synthetic fixture press',m:'가슴',w:'30',reps:'9'}]
        }])));
        await page.locator('#btnSettings').click();
        await card.getByRole('button',{name:'Google Drive 연결'}).click();
        await status.getByText('전송 동의 필요').waitFor();
        assert.equal(await page.evaluate(()=>window.fixtureSends?.length||0),0);
        await card.screenshot({path:output+'/drive-consent-'+width+'.png'});
        await card.getByRole('button',{name:'동기화 ON · 동의하고 전송'}).click();
        await status.getByText('동기화 완료').waitFor();
        await card.screenshot({path:output+'/drive-synced-'+width+'.png'});
        const saved=await page.evaluate(()=>window.fixtureSends[0]);
        const json=JSON.parse(saved);
        assert.equal(json.days.length,28);
        assert.equal(json.days.at(-1).date,'2026-12-04');
        assert(!saved.includes('only-synthetic'));
        if(width===390)fs.writeFileSync(output+'/drive-analysis-synthetic.json',JSON.stringify(json,null,2)+'\n');
        await context.setOffline(true);
        await status.getByText('오프라인 · 로컬에만 저장됨').waitFor();
        await card.screenshot({path:output+'/drive-offline-'+width+'.png'});
        await context.setOffline(false);
        await status.getByText('동기화 완료').waitFor();
        await card.getByRole('button',{name:'자동 동기화 끄기'}).click();
        await status.getByText('꺼짐',{exact:true}).waitFor();
        await card.screenshot({path:output+'/drive-disconnected-'+width+'.png'});
        await card.getByRole('button',{name:'Google Drive 연결'}).click();
        await card.getByRole('button',{name:'동기화 ON · 동의하고 전송'}).click();
        await status.getByText('동기화 완료').waitFor();
        await page.reload();
        await page.locator('#btnSettings').click();
        await status.getByText('재인증 필요').waitFor();
        await card.screenshot({path:output+'/drive-reauth-'+width+'.png'});
        await card.getByRole('button',{name:'Google Drive 연결'}).click();
        await page.evaluate(()=>{
          window.fixtureRemote={id:'local-fixture',name:'외부에서 이름 변경',shared:true};
        });
        await card.getByRole('button',{name:'동기화 ON · 동의하고 전송'}).click();
        await status.getByText('파일 또는 권한 확인 필요').waitFor();
        await card.screenshot({path:output+'/drive-error-'+width+'.png'});
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
        assert.deepEqual(forbidden,[]);
        assert.deepEqual(errors,[]);
        console.log('PASS '+width+'px real app with isolated Drive fixture: production OFF, zero Google requests, consent, sync, offline, disconnect, reauth, blocked remote');
      }finally{await context.close();}
    }
  }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
