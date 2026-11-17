// Saved closure reader. Hash BEFORE invocation; no combat, DB, network or Git mutation.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {ROUND11_ROOM_GEAR,chooseRoomGearChance,roomGearPool} from '../round-eleven-rewards.ts';
import {ROUND8_REWARDS} from '../round8-boss-rewards.ts';
import {RULES_V2} from '../../../supabase/functions/_shared/domain/rules-v2.ts';
const root='scripts/balance/round11-evidence',path='docs/balance/2026-11-16-2.0-proposal.json';
const digest=b=>createHash('sha256').update(b).digest('hex'),hash=p=>digest(readFileSync(p));
const git=(...args)=>execFileSync('git',['--no-optional-locks','-c',`safe.directory=${process.cwd().replaceAll('\\','/')}`,...args],{maxBuffer:100_000_000});
assert.equal(git('rev-parse','HEAD').toString().trim(),'b9dab6a806f783d7394298529b45cec9dbc3848d');
const base=JSON.parse(git('show',`HEAD:${path}`).toString('utf8')),now=JSON.parse(readFileSync(path,'utf8')),r=now.round11;
const history={...now};delete history.round11;history.currentRound=10;assert.deepEqual(history,base);
const mdPath=path.replace('.json','.md'),oldMd=git('show',`HEAD:${mdPath}`).toString('utf8'),newMd=readFileSync(mdPath,'utf8'),boundary='## Round 10 (final)';
assert.equal(newMd.slice(newMd.indexOf(boundary)),oldMd.slice(oldMd.indexOf(boundary)));
assert.deepEqual(git('diff','--name-only').toString().trim().split(/\r?\n/).sort(),[path,mdPath].sort());
for(const p of['docs/ROADMAP.md','docs/game-info/future-updates.draft.json','docs/superpowers/specs/2026-10-29-next-patch-ideas.md','scripts/balance/round8-boss-rewards.ts','scripts/balance/round-ten-dungeons.ts'])assert.equal(hash(p),digest(git('show',`HEAD:${p}`)));
assert.equal(r.method.reusedRound10DataHash,digest(JSON.stringify(base.round10)));
assert.deepEqual(r.copyNumbers.roomGearChance,ROUND11_ROOM_GEAR);assert.deepEqual(r.copyNumbers.bossRewards,ROUND8_REWARDS);
const stats=rows=>{let N=0n,R=0n,B=0n;for(const c of rows){N+=BigInt(c.fights*c.memberWins.length);for(const m of c.memberWins){R+=BigInt(m.won[0]+m.won[1]+m.won[2]);B+=BigInt(m.won[3]);}}return{N,R,B};};
let hashes=0,gridPoints=0;const rows=[];
for(const row of r.results){
  const old=base.round10.results.find(x=>x.dungeon===row.dungeon),a=stats(old.baseline),b=stats(old.proposed),fit=row.fit;
  assert.equal(a.N,1134000n);assert.equal(b.N,1134000n);assert.equal(b.R,3n*b.N);
  assert.deepEqual(fit,chooseRoomGearChance(old.baseline,old.proposed));assert.deepEqual(row.pool,roomGearPool(row.dungeon));
  assert.equal(row.pool.source,'chest-fallback');assert.equal(row.pool.gearTier,RULES_V2.dungeon.rewardsById[row.dungeon].chest.gearTier);
  const target=a.B*30n*b.N,value=c=>a.N*(100n*b.B+b.R*BigInt(c));
  const abs=x=>x<0n?-x:x,selected=Math.round(fit.roomGearChance*100),selectedGap=abs(value(selected)-target);
  assert(9n*target<=10n*value(selected)&&10n*value(selected)<=11n*target);
  for(let c=0;c<=100;c++){
    gridPoints++;const v=value(c);if(9n*target<=10n*v&&10n*v<=11n*target){const gap=abs(v-target);assert(gap>=selectedGap);if(gap===selectedGap)assert(c>=selected);}
  }
  for(const k of['xp','money','salvage'])assert.equal(fit.after[k],old.fit.after[k]);
  assert(Object.values(fit.checks).every(check=>check.inside));assert.equal(fit.capInsufficient,false);assert.equal(fit.gearShortfall.toLowerBound,0);
  assert(Math.abs(fit.after.gear-(Number(b.B)/Number(b.N)+Number(b.R)/Number(b.N)*fit.roomGearChance))<1e-12);
  for(const[p,expected]of Object.entries(old.sourceHashes)){assert.equal(hash(p),expected);hashes++;}
  rows.push({dungeon:row.dungeon,chance:fit.roomGearChance,gear:fit.after.gear,gearRatio:fit.checks.gear.ratio});
}
for(const[p,expected]of Object.entries(r.provenance.sourceHashes)){assert.equal(hash(p),expected);hashes++;}
const result={passed:true,historyPreserved:true,planDocsUntouched:true,fightsUnchanged:true,allFourBands:true,gridPointsChecked:gridPoints,hashesChecked:hashes,rows};
writeFileSync(`${root}/audit.json`,JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result));
