const fs = require('node:fs'), vm = require('node:vm'), assert = require('node:assert/strict');
const source = fs.readFileSync('app.js','utf8');
const storage = new Map();
const context = vm.createContext({localStorage:{getItem:k=>storage.get(k)??null}});
const model = vm.runInContext(source.slice(0,source.indexOf('/* Body measurements'))+'\nCaloriePlan', context);
const stamp = '2026-12-04T00:00:00Z';
const goals = [
  {date:'2026-12-01',training:2925,rest:2600,updatedAt:stamp},
  {date:'2026-12-15',training:2800,rest:null,updatedAt:stamp}
];
const manual = {name:'기본',days:[{date:'2026-12-02',type:'training',updatedAt:stamp}]};
const settings = {version:1,revision:0,goals,plans:[manual]};
assert.equal(model.validate(settings),settings);
for (const training of [0,-1,10.5,Infinity,'2925']) {
  const invalid = structuredClone(settings);
  invalid.goals[0].training=training;
  assert.throws(()=>model.validate(invalid));
}
assert.throws(()=>model.read('{'));
assert.equal(model.today(new Date('2026-12-03T14:59:59Z')),'2026-12-03');
assert.equal(model.today(new Date('2026-12-03T15:00:00Z')),'2026-12-04');
assert.equal(model.offset('2027-01-01',-1),'2026-12-31');
assert.equal(model.offset('2028-02-29',1),'2028-03-01');
assert.equal(model.offset('2028-03-01',-1),'2028-02-29');
assert(!model.validDate('2026-02-29'));
assert.equal(model.goalImpact(goals,'2026-12-01'),'2026-12-01 ~ 2026-12-14');
function summarize(date, meal, override, exercise = []) {
  return model.summarize(date,goals,override,exercise,meal?{[model.offset(date,1)]:meal}:{});
}
assert.equal(summarize('2026-11-30').calorieTargetKcal,null);
assert.equal(summarize('2026-12-14',null,'training').calorieAssumptionKcal,2925);
assert.equal(summarize('2026-12-15',null,'training').calorieAssumptionKcal,2800);
assert.equal(summarize('2026-12-15',null,'rest').calorieTargetKcal,null);
assert.equal(summarize('2026-12-12',null,null,[{}]).dayTypeSource,'completed_workout');
assert.equal(summarize('2026-12-12',null,'rest',[{}]).dayTypeSource,'manual');
assert.equal(summarize('2026-12-12').dayTypeSource,'no_workout_record');
for (const status of ['over','under','within','unknown','cleared']) {
  const result = summarize('2026-12-03',{status,kcalAbs:null});
  assert.equal(result.mealStatus,status==='cleared'?'assumed_on_target':status);
  assert.equal(result.calculationBasis,status==='cleared'?'target_assumption':'unavailable');
  assert.equal(result.actualIntakeKcal,null);
  assert.equal(result.calorieEstimateKcal,null);
}
assert.equal(summarize('2026-12-03',{status:'under',kcalAbs:2600}).calorieEstimateKcal,0);
assert.equal(summarize('2026-12-03',{status:'under',kcalAbs:3000}).calorieEstimateKcal,null);
assert.equal(summarize('2026-12-03',{status:'over',kcalAbs:300},'training').calorieEstimateKcal,3225);
assert.equal(summarize('2026-12-03',{status:'under',kcalAbs:300},'training').calorieEstimateKcal,2625);
const body = {records:[],previousDayMeals:{'2026-12-04':{status:'over',kcalAbs:300}}};
const analyze = ({days=28, profile='기본', clock=new Date(stamp)}={})=>
  model.analyze({days,profile,clock,settings,body,completed:new Map()});
assert.equal(analyze().period.start,'2026-11-07');
assert.equal(analyze({days:90}).period.start,'2026-09-06');
assert.equal(analyze({clock:new Date('2028-03-01T01:00Z')}).period.start,'2028-02-03');
assert.equal(analyze().days.length,28);
assert.equal(analyze().days.at(-2).mealStatus,'over');
assert.equal(analyze().days.at(-1).mealStatus,'assumed_on_target');
assert.equal(analyze().days.at(-3).dayType,'training');
assert.equal(analyze({profile:'다른 플랜'}).days.at(-3).dayType,'rest');
model.setDay(settings,'기본','2026-12-02',null);
assert.equal(manual.days[0].type,null);
assert.equal(analyze().days.at(-3).dayTypeSource,'no_workout_record');
assert.equal(storage.size,0,'analysis and validation never persist assumptions');
console.log('PASS goal/date boundaries, 28/90 days, explicit vs assumed, null/zero, edit/clear, plan isolation');
