const fs = require('node:fs'), http = require('node:http'), assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {chromium} = require('playwright');
const baseline = 'eaafb21bede16d419431fbcd9bfccd05dd2d742d';
const files = ['index.html', 'app.js', 'style.css', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
const previous = new Map(files.map(name => [name, execFileSync('git', ['show', baseline + ':' + name])]));
const v185 = '5f277af1534c18485ec41d56eca5501630c42ce8';
const previousSettings = new Map(files.map(name => [name, execFileSync('git', ['show', v185 + ':' + name])]));
const key = 'geunlog-calorie-plan-v1', legacyKey = 'geunlog-body-v1', overlayKey = 'geunlog-body-overlay-v1';
const logKey = 'bulk-routine-log-v1';
const out = 'test-results';
fs.mkdirSync(out, {recursive:true});
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const old = url.pathname.startsWith('/v184/');
  const file = url.pathname.split('/').at(-1) || 'index.html';
  if (!files.includes(file)) { res.writeHead(404).end(); return; }
  let bytes = old ? previous.get(file) : url.pathname.startsWith('/v185/') ? previousSettings.get(file) : fs.readFileSync(file);
  if (file === 'app.js' && url.searchParams.has('test')) {
    bytes = bytes.toString().replace('  function committedWeek() {',
      '  window.calorieTests={analysisSnapshot,allProfilesSnapshot,transferSnapshot,importTransfer};\n  function committedWeek() {');
  }
  res.setHeader('Content-Type', {js:'text/javascript',css:'text/css',html:'text/html'}[file.split('.').at(-1)] || 'application/octet-stream');
  res.end(bytes);
});
const clock = new Date('2026-12-03T16:00:00Z');
const stamp = clock.toISOString();
async function fixture(context, origin) {
  const page = await context.newPage();
  await page.clock.setFixedTime(clock);
  await page.goto(origin);
  await page.evaluate(({key, legacyKey, logKey, stamp}) => {
    const makeRecord = (id, at, note) => ({id, at, weight:77, muscle:33, waist:82, note,
      device:'합성 체중계', createdAt:stamp, updatedAt:stamp});
    localStorage.setItem(legacyKey, JSON.stringify({version:1, baseline:null, records:[
      makeRecord('test-am','2026-12-04T07:00','합성 오전 메모'),
      makeRecord('test-pm','2026-12-04T09:00','합성 추가 측정')
    ]}));
    const saved = [{date:'2026-12-03', dayKey:'thu', entries:[
      {id:'s-1',n:'합성 맨몸 스쿼트',m:'하체',w:'0',reps:'10',rir:0},
      {id:'s-2',n:'합성 플랭크',m:'복근',w:'-',reps:'1'}
    ]}];
    localStorage.setItem(logKey,JSON.stringify(saved));
    localStorage.setItem(logKey+'::테스트 플랜',JSON.stringify([{...saved[0],entries:[
      {id:'other',n:'내보내면 안 되는 다른 플랜',m:'등',w:'10',reps:'3'}
    ]}]));
    localStorage.setItem('bulk-routine-profiles-v1',JSON.stringify(['기본','테스트 플랜']));
    localStorage.setItem('bulk-routine-active-profile-v1',JSON.stringify('기본'));
  }, {key, legacyKey, logKey, stamp});
  await page.reload();
  return page;
}
const tab = (page, name) => page.locator('#modeToggle button').filter({hasText:new RegExp('^'+name+'$')}).click();
const body = async page => { await tab(page,'통계'); await page.locator('#bodyStatsTab').click(); };
const day = (page, date) => page.locator('[data-calendar-day="'+date+'"]').click();
const read = (page, name) => page.evaluate(name=>localStorage.getItem(name),name);
const snapshot = (page, days=28) => page.evaluate(days=>calorieTests.analysisSnapshot(days),days);
const getDay = (exported, date) => exported.days.find(day=>day.date===date);
const goalForm = page => page.locator('#calorieGoalForm');
async function setGoal(page, date, training, rest) {
  const form = goalForm(page);
  await form.locator('[data-goal-date]').click();
  const calendar=page.getByRole('dialog',{name:'적용 시작일 선택'});
  const [year,month]=date.split('-');
  await calendar.locator('[data-year]').selectOption(year);
  await calendar.locator('[data-month]').selectOption(String(Number(month)-1));
  await calendar.locator('[data-day="'+date+'"]').click();
  await calendar.locator('[data-apply]').click();
  await form.locator('[name=training]').fill(training);
  await form.locator('[name=rest]').fill(rest);
  await form.getByRole('button', {name:'목표 저장'}).click();
}
async function editMeal(page,status,kcal) {
  const dialog = page.locator('dialog.body-dialog');
  await dialog.locator('[name=meal]').selectOption(status);
  if (kcal) await dialog.locator('[name=kcal]').fill(kcal);
  await dialog.getByRole('button',{name:'저장'}).click();
  await dialog.waitFor({state:'hidden'});
}
async function assertText(locator, text) {
  await locator.getByText(text, {exact:false}).first().waitFor();
}
async function downloadAnalysis(page) {
  const pending = page.waitForEvent('download');
  await page.locator('#btnAnalysisExport').click();
  const download = await pending;
  return JSON.parse(fs.readFileSync(await download.path(),'utf8'));
}
async function syntheticPreview(browser, origin, width) {
  const context = await browser.newContext({viewport:{width,height:844}, isMobile:true, hasTouch:true,
    timezoneId:'Asia/Seoul', serviceWorkers:'block', acceptDownloads:true});
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (!url.href.startsWith(origin + '/')) return route.abort();
    if (url.pathname === '/app.js') {
      url.searchParams.set('test','1');
      return route.continue({url:url.href});
    }
    return route.continue();
  });
  try {
    const page = await fixture(context,origin), errors=[];
    page.on('pageerror', error=>errors.push(error.message));
    const old = await context.newPage();
    await old.clock.setFixedTime(clock);
    await old.goto(origin+'/v184/');
    await old.locator('#btnSettings').click();
    await old.locator('#btnDataExportAll').locator('xpath=ancestor::div[contains(@class,"settings-card")]').screenshot({path:out+'/calorie-before-backup-'+width+'.png'});
    await old.locator('#btnSettingsBack').click();
    await body(old);
    await day(old,'2026-12-03');
    await old.setViewportSize({width,height:1900});
    await old.locator('.body-month-panel').screenshot({path:out+'/calorie-before-calendar-'+width+'.png'});
    await old.setViewportSize({width,height:844});
    await old.getByRole('button',{name:'전날 식사 수정'}).click(); // v184 remains open across the new settings write.
    await page.locator('#btnSettings').click();
    assert.equal(await goalForm(page).locator('[name=training]').inputValue(),'');
    assert.equal(await goalForm(page).locator('[name=startDate]').inputValue(),'');
    await page.locator('.calorie-settings[aria-label]').screenshot({path:out+'/calorie-goals-empty-'+width+'.png'});
    const beforeBody = await read(page,legacyKey);
    assert.equal(getDay(await snapshot(page),'2026-12-03').calorieTargetKcal,null);

    await setGoal(page,'2026-12-01','2925','2600');
    const retro = page.getByRole('dialog',{name:'목표 적용 기간 확인'});
    await assertText(retro,'2026-12-01 이후');
    await retro.getByRole('button',{name:'목표 적용'}).click();
    await assertText(page.locator('#calorieGoalStatus'),'칼로리 목표를 저장했어요');
    const originalGoals = await read(page,key);
    await editMeal(old,'within'); // Old binary writes its existing overlay key, after newer goal setup.
    assert.equal(await read(page,key),originalGoals);
    assert.equal(getDay(await snapshot(page),'2026-12-02').mealStatus,'within');
    await old.close();

    await setGoal(page,'2026-12-04','2800','2400');
    await assertText(page.locator('#calorieGoalStatus'),'칼로리 목표를 저장했어요');
    await page.locator('.calorie-settings[aria-label] summary').click();
    await page.locator('.calorie-settings[aria-label]').screenshot({path:out+'/calorie-goal-history-'+width+'.png'});
    await setGoal(page,'2026-12-01','3000','2500');
    await assertText(retro,'2026-12-01 ~ 2026-12-03');
    await retro.screenshot({path:out+'/calorie-retro-confirm-'+width+'.png'});
    await retro.getByRole('button',{name:'취소'}).click();

    if(width===390){
      // A stale editor must not silently overwrite the settings saved from another tab.
      const second=await context.newPage();
      await second.clock.setFixedTime(clock);
      await second.goto(origin);
      await second.locator('#btnSettings').click();
      await setGoal(second,'2026-12-15','2700','2300');
      await assertText(second.locator('#calorieGoalStatus'),'칼로리 목표를 저장했어요');
      const twoTabs=await read(page,key);
      await setGoal(page,'2026-12-16','2500','2100');
      await assertText(page.locator('#calorieGoalStatus'),'다른 화면에서 칼로리 설정이 바뀌었어요');
      assert.equal(await read(page,key),twoTabs);
      await second.close();
    }
    await page.locator('#btnSettingsBack').click();
    await body(page);
    await day(page,'2026-12-03');
    await page.locator('.body-calorie-day summary').click();
    await assertText(page.locator('.body-calorie-day'),'목표 가정값 2925 kcal');
    await page.locator('[data-calorie-day]').selectOption('rest');
    await assertText(page.locator('.body-calorie-day'),'휴식일 · 수동 지정');
    assert(await page.locator('.body-calorie-day').evaluate(element =>
      element.clientWidth >= element.parentElement.clientWidth - 24), 'day controls occupy the full detail width');
    await page.locator('.body-calorie-day').screenshot({path:out+'/calorie-day-selection-'+width+'.png'});
    await page.locator('[data-calorie-day]').selectOption('');
    await assertText(page.locator('.body-calorie-day'),'훈련일 · 저장된 웨이트 기록');
    await page.locator('[data-calorie-meal]').click();
    const meal = page.locator('dialog.body-dialog');
    await assertText(meal,'2026-12-03 식사');
    await meal.locator('[name=meal]').selectOption('over');
    await meal.locator('[name=kcal]').fill('300');
    await meal.screenshot({path:out+'/calorie-meal-edit-'+width+'.png'});
    await meal.getByRole('button',{name:'저장'}).click();
    await assertText(page.locator('.body-calorie-day'),'차이 기반 추정값 3225 kcal');
    await page.setViewportSize({width,height:1900});
    await page.locator('.body-month-panel').screenshot({path:out+'/calorie-after-calendar-'+width+'.png'});
    await page.setViewportSize({width,height:844});
    if(width===390){
      // Later changes to actual workout records override the prior auto classification.
      const raw=await read(page,logKey);
      await page.evaluate(key=>localStorage.removeItem(key),logKey);
      assert.equal(getDay(await snapshot(page),'2026-12-03').dayTypeSource,'no_workout_record');
      await page.evaluate(({key,raw})=>localStorage.setItem(key,raw),{key:logKey,raw});
      assert.equal(getDay(await snapshot(page),'2026-12-03').dayTypeSource,'completed_workout');
      await day(page,'2026-12-04');
      await page.locator('.body-calorie-day summary').click();
      await page.locator('[data-calorie-day]').selectOption('rest');
      await assertText(page.locator('.body-calorie-day'),'휴식일 · 수동 지정');
    }
    const beforeExportOverlay = await read(page,overlayKey);
    assert.equal(JSON.parse(beforeExportOverlay).previousDayMeals['2026-12-04'].kcalAbs,300);

    await page.locator('#btnSettings').click();
    await page.locator('.settings-data-card.calorie-settings').screenshot({path:out+'/calorie-after-export-'+width+'.png'});
    const analysis = await downloadAnalysis(page);
    assert.deepEqual(analysis,await snapshot(page));
    assert.deepEqual(analysis.period,{start:'2026-11-07',end:'2026-12-04'});
    assert.equal(analysis.format,'geunlog-analysis');
    assert.equal(analysis.schemaVersion,1);
    assert.equal(analysis.timezone,'Asia/Seoul');
    const thursday = getDay(analysis,'2026-12-03'), friday = getDay(analysis,'2026-12-04');
    assert.equal(thursday.workoutSets.length,2);
    assert.deepEqual(thursday.workoutSets.map(s=>[s.weight,s.rir]),[[0,0],[null,null]]);
    assert.equal(thursday.calorieEstimateKcal,3225);
    assert.equal(thursday.actualIntakeKcal,null);
    assert.equal(thursday.calculationBasis,'difference_estimate');
    assert.equal(thursday.steps,null);
    assert.equal(thursday.completedCardio,null);
    assert.equal(friday.calorieTargetKcal,2400);
    assert.equal(friday.mealStatus,'assumed_on_target');
    assert.equal(friday.bodyMeasurements.length,2);
    assert.deepEqual(friday.bodyMeasurements.map(r=>r.note),['합성 오전 메모','합성 추가 측정']);
    assert.equal(getDay(analysis,'2026-12-02').calculationBasis,'unavailable');
    assert(!JSON.stringify(analysis).includes('내보내면 안 되는'));
    for (const word of ['overlay','legacySnapshot','draft','updatedAt','changes']) assert(!JSON.stringify(analysis).includes('"'+word+'"'));
    await page.locator('#analysisDays').selectOption('90');
    const long = await downloadAnalysis(page);
    assert.equal(long.days.length,90);
    assert.equal(long.period.start,'2026-09-06');
    if (width===390) fs.writeFileSync(out+'/geunlog-analysis-synthetic.json',JSON.stringify(analysis,null,2)+'\n');
    assert.equal(await read(page,legacyKey),beforeBody);
    assert.equal(await read(page,overlayKey),beforeExportOverlay);

    // Actual download data, then restore against an empty calorie store plus local body keys.
    const full = await page.evaluate(()=>calorieTests.allProfilesSnapshot());
    const single = await page.evaluate(()=>calorieTests.transferSnapshot());
    assert.equal(single.calorieGoals.goals.length,width===390?3:2);
    assert.equal(full.bodyMeasurements.previousDayMeals['2026-12-04'].kcalAbs,300);
    const beforeFailure = await page.evaluate(()=>Object.fromEntries(Object.entries(localStorage)));
    const failed = await page.evaluate(async ({key,full})=>{
      const original=Storage.prototype.setItem;
      Storage.prototype.setItem=function(k,v){if(k===key)throw new DOMException('quota','QuotaExceededError'); return original.call(this,k,v);};
      try { await calorieTests.importTransfer(full);return false; }
      catch (error) { return error.name==='QuotaExceededError'; }
      finally { Storage.prototype.setItem=original; }
    },{key,full});
    assert(failed);
    assert.deepEqual(await page.evaluate(()=>Object.fromEntries(Object.entries(localStorage))),beforeFailure);
    const legacyBackup = structuredClone(single);
    delete legacyBackup.calorieGoals;
    delete legacyBackup.profile.calorieDays;
    await page.evaluate(data=>calorieTests.importTransfer(data),legacyBackup);
    assert.deepEqual(JSON.parse(await read(page,key)).goals,full.calorieGoals.goals);
    assert.equal(await read(page,overlayKey),beforeExportOverlay);
    if(width===390){
      const conflict=structuredClone(full);
      conflict.calorieGoals.goals[0].training++;
      const beforeConflict=await page.evaluate(()=>Object.fromEntries(Object.entries(localStorage)));
      const clash=await page.evaluate(async backup=>{
        try { await calorieTests.importTransfer(backup);return ''; }catch(error){return error.message;}
      },conflict);
      assert.match(clash,/칼로리 목표가 현재 이력과 달라요/);
      assert.deepEqual(await page.evaluate(()=>Object.fromEntries(Object.entries(localStorage))),beforeConflict);
      // Test restore into a fresh origin, then rename/delete the restored plan through the UI.
      const cleanContext=await browser.newContext({serviceWorkers:'block',timezoneId:'Asia/Seoul'});
      await cleanContext.route('**/*', route=>{
        const url=new URL(route.request().url());
        if(!url.href.startsWith(origin+'/'))return route.abort();
        if(url.pathname==='/app.js'){url.searchParams.set('test','1');return route.continue({url:url.href});}
        return route.continue();
      });
      try {
        const clean=await cleanContext.newPage();
        await clean.clock.setFixedTime(clock);
        await clean.goto(origin);
        const restored=await clean.evaluate(backup=>calorieTests.importTransfer(backup),full);
        await clean.locator('#btnSettings').click();
        const select=name=>clean.locator('.profile-select').filter({hasText:name});
        await select(restored[0]).click();
        assert.equal(getDay(await snapshot(clean),'2026-12-04').dayTypeSource,'manual');
        assert.equal(getDay(await snapshot(clean),'2026-12-03').calorieEstimateKcal,3225);
        await clean.locator('#btnShowRenameProfile').click();
        await clean.locator('#renameProfileName').fill('검증용 이름 변경');
        await clean.locator('#btnRenameProfile').click();
        await clean.getByRole('button',{name:/검증용 이름 변경.*사용 중/}).waitFor();
        assert.equal(getDay(await snapshot(clean),'2026-12-04').dayTypeSource,'manual');
        await select(restored[1]).click();
        assert.equal(getDay(await snapshot(clean),'2026-12-04').dayTypeSource,'no_workout_record');
        await clean.locator('.btn-hist-del[data-name="검증용 이름 변경"]').click();
        await clean.getByRole('dialog',{name:'플랜 삭제'}).getByRole('button',{name:'플랜 삭제'}).click();
        await clean.locator('.btn-hist-del[data-name="검증용 이름 변경"]').waitFor({state:'detached'});
        assert(!JSON.parse(await read(clean,key)).plans.some(p=>p.name==='검증용 이름 변경'));
        assert.equal(JSON.parse(await read(clean,key)).goals.length,3);
        console.log('PASS concurrent goal editor, late set add/delete, v2 full restore, profile rename/delete, conflicting backup rejection');
      } finally { await cleanContext.close(); }
    }

    await page.locator('#btnSettingsBack').click();
    await day(page,'2026-12-03');
    await page.locator('.body-calorie-day summary').click();
    await page.locator('[data-calorie-meal]').click();
    await meal.locator('[name=meal]').selectOption('cleared');
    await meal.screenshot({path:out+'/calorie-meal-clear-'+width+'.png'});
    await meal.getByRole('button',{name:'저장'}).click();
    await assertText(page.locator('.body-calorie-day'),'목표 가정값 2925 kcal');
    assert.equal(JSON.parse(await read(page,overlayKey)).previousDayMeals['2026-12-04'].status,'cleared');

    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
    await page.locator('#btnSettings').click();
    const goals=page.locator('.calorie-settings[aria-label]');
    if(!await goals.locator('details').evaluate(el=>el.open))await goals.locator('summary').click();
    const dateTrigger=goalForm(page).locator('[data-goal-date]');
    const selectedBefore=await goalForm(page).locator('[name=startDate]').inputValue();
    await dateTrigger.click();
    const picker=page.getByRole('dialog',{name:'적용 시작일 선택'});
    await picker.locator('[data-next]').click();
    await picker.locator('[data-day="2027-01-01"]').click();
    await picker.screenshot({path:out+'/v186-date-'+width+'.png'});
    await page.keyboard.press('Escape');
    await picker.waitFor({state:'detached'});
    assert.equal(await goalForm(page).locator('[name=startDate]').inputValue(),selectedBefore);
    assert(await dateTrigger.evaluate(el=>document.activeElement===el));
    await goals.getByRole('button',{name:'2026-12-04 목표 수정'}).click();
    assert(await dateTrigger.isDisabled());
    assert.equal(await goalForm(page).locator('[name=training]').inputValue(),'2800');
    await goalForm(page).getByRole('button',{name:'수정 취소'}).click();
    assert(await dateTrigger.isEnabled());
    const deletionKey='geunlog-calorie-goal-deletions-v1';
    const legacyCalorie=await read(page,key), bodyBeforeDelete=await read(page,legacyKey),
      overlayBeforeDelete=await read(page,overlayKey);
    const priorSettings=await context.newPage();
    await priorSettings.clock.setFixedTime(clock);
    await priorSettings.goto(origin+'/v185/');
    await priorSettings.locator('#btnSettings').click();
    await priorSettings.locator('.calorie-settings[aria-label] summary').click();
    await priorSettings.locator('.calorie-settings[aria-label]').screenshot({path:out+'/v185-settings-goals-'+width+'.png'});
    await priorSettings.locator('#btnDataExportAll').locator('xpath=ancestor::div[contains(@class,"settings-card")]').screenshot({path:out+'/v185-settings-backup-'+width+'.png'});
    await goals.screenshot({path:out+'/v186-settings-goals-'+width+'.png'});
    const remove=goals.getByRole('button',{name:'2026-12-04 목표 삭제'});
    await remove.click();
    const deletion=page.getByRole('dialog',{name:'칼로리 목표 삭제'});
    await assertText(deletion,'2026-12-01');
    await deletion.screenshot({path:out+'/v186-delete-'+width+'.png'});
    await deletion.getByRole('button',{name:'취소'}).click();
    assert.equal(await read(page,deletionKey),null);
    await remove.click();
    await deletion.getByRole('button',{name:'목표 삭제'}).click();
    await assertText(page.locator('#calorieGoalStatus'),'삭제했어요');
    assert.equal(await read(page,key),legacyCalorie);
    assert.equal(await read(page,legacyKey),bodyBeforeDelete);
    assert.equal(await read(page,overlayKey),overlayBeforeDelete);
    assert.equal(getDay(await snapshot(page),'2026-12-04').calorieTargetKcal,2600);
    assert.deepEqual((await page.evaluate(()=>calorieTests.allProfilesSnapshot())).calorieGoals.deletedDates,['2026-12-04']);
    const oldForm=goalForm(priorSettings);
    await oldForm.locator('[name=startDate]').fill('2026-12-04');
    await oldForm.locator('[name=training]').fill('3100');
    await oldForm.locator('[name=rest]').fill('2500');
    await oldForm.getByRole('button',{name:'목표 저장'}).click();
    const legacyConfirm=priorSettings.getByRole('dialog',{name:'목표 적용 기간 확인'});
    await legacyConfirm.getByRole('button',{name:'목표 적용'}).click();
    await assertText(priorSettings.locator('#calorieGoalStatus'),'칼로리 목표를 저장했어요');
    await priorSettings.close();
    await page.evaluate(backup=>calorieTests.importTransfer(backup),single);
    assert.equal(getDay(await snapshot(page),'2026-12-04').calorieTargetKcal,2600);
    for(const [id,label] of [['btnDataExportAll','backup'],['btnAnalysisExport','analysis'],['btnRecordExport','share']]){
      const card=page.locator('#'+id).locator('xpath=ancestor::*[contains(@class,"settings-data-card")]');
      if(label==='share'&&!await card.evaluate(el=>el.open))await card.locator('summary').click();
      await card.screenshot({path:out+'/v186-'+label+'-'+width+'.png'});
    }
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
    console.log('PASS '+width+'px v186 picker cancel/focus, history edit/cancel, delete/cancel, export tombstone, old restore and delayed legacy write');
    await page.reload();
    await page.locator('#btnSettings').click();
    if(!await goals.locator('details').evaluate(el=>el.open))await goals.locator('summary').click();
    const first=goals.getByRole('button',{name:'2026-12-01 목표 삭제'});
    await first.click();
    await assertText(deletion,'목표 미설정');
    await page.evaluate(deleteKey=>{
      const original=Storage.prototype.setItem;
      window.restoreDeleteWrite=()=>{Storage.prototype.setItem=original;};
      Storage.prototype.setItem=function(key,value){
        if(key===deleteKey)throw new DOMException('합성 저장 공간 부족','QuotaExceededError');
        return original.call(this,key,value);
      };
    },deletionKey);
    await deletion.getByRole('button',{name:'목표 삭제'}).click();
    await assertText(page.locator('#calorieGoalStatus'),'합성 저장 공간 부족');
    await page.evaluate(()=>window.restoreDeleteWrite());
    assert.deepEqual(JSON.parse(await read(page,deletionKey)),['2026-12-04']);
    await first.click();
    await deletion.getByRole('button',{name:'목표 삭제'}).click();
    await assertText(page.locator('#calorieGoalStatus'),'삭제했어요');
    assert.equal(getDay(await snapshot(page),'2026-12-04').calorieTargetKcal,null);
    const deletedBackup=await page.evaluate(()=>calorieTests.transferSnapshot());
    assert.deepEqual(deletedBackup.calorieGoals.deletedDates,['2026-12-04','2026-12-01']);
    await setGoal(page,'2026-12-04','2750','2550');
    await assertText(page.locator('#calorieGoalStatus'),'저장했어요');
    assert.deepEqual(JSON.parse(await read(page,deletionKey)),['2026-12-01']);
    assert.equal(getDay(await snapshot(page),'2026-12-04').calorieTargetKcal,2550);
    const conflict=await page.evaluate(async data=>{
      try{await calorieTests.importTransfer(data);return '';}catch(error){return error.message;}
    },deletedBackup);
    assert.match(conflict,/목표가 백업에서 삭제된 상태/);
    assert.deepEqual(errors,[]);
    console.log('PASS '+width+'px actual v184/v185 settings/calendar; delayed v184 meal, KST, export schema/real zero, quota rollback, v1 restore, exception clear');
  } finally { await context.close(); }
}
(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const browser=await chromium.launch();
  try{
    for (const width of [320,390]) await syntheticPreview(browser,'http://127.0.0.1:'+server.address().port,width);
  } finally { await browser.close(); await new Promise(resolve=>server.close(resolve)); }
})().catch(error=>{console.error(error);process.exitCode=1;});
