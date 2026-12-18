// Aster's fixture build is the permanent baseline. New points and purchases are local examples.
;(()=>{
const labels=['Strength','Agility','Vitality','Endurance','Precision']
const glyphs=['sword','boots-light','hp','stamina','bow']
const attributes=[
 'Each Strength adds damage. Arena damage also depends on swing time. Whole damage can take more than one point to change.',
 'Shorter attack intervals are faster. Agility also makes you harder to hit.',
 'Vitality raises health in adventures and in the Arena.',
 'Endurance raises stamina and load capacity. Your current stamina does not refill.',
 'Precision raises hit chance, critical chance and critical damage. Aim is a separate weapon bonus.'
]
const classes={
 guardian:{bonus:'Vitality +5% · Endurance +5%',desc:'More health and stamina.',split:[2,0,5,2,1],tip:'Build Vitality and Endurance. A shield helps in long fights.'},
 berserker:{bonus:'Strength +10%',desc:'Every hit lands harder.',split:[5,1,2,1,1],tip:'Build Strength for damage. Add Vitality for longer runs.'},
 duelist:{bonus:'Agility +5% · Precision +5%',desc:'Faster attacks and 40% more damage in the Arena.',split:[2,4,0,0,4],tip:'Build Agility and Precision. Add Endurance for your gear.'}
}
const names={reset:'Points reset',change:'Class change'}
const upper=x=>x[0].toUpperCase()+x.slice(1)
const clone=x=>structuredClone(x)
const sum=points=>points.reduce((a,b)=>a+b,0)
const remaining=()=>s.earned-sum(s.draft.points)
const ro=()=>variant==='readonly'
const tabNames=()=>pages[current].tabs
const options=(items,selected)=>items.map(x=>`<option ${x===selected?'selected':''}>${x}</option>`).join('')
const SHOP=pages.shop.tabs.length
pages.shop.tabs=[...pages.shop.tabs,'Build']
const base=()=>({points:[2,2,2,2,2],cls:'guardian',stance:'balanced',potion:'Below 40% health',target:'Lowest health',reset:null})
const hasReset=()=>s.draft.points.some((v,i)=>v<s.live.points[i])
const isChange=()=>s.draft.cls!==s.live.cls
let s
function reset(v,params){
  const shopSample=['shop','paid','cancelled','payerror','payment','choose'].includes(v)
  current=shopSample||params?.get('menu')==='shop'?'shop':'gladiator'
  tabIndex=current==='shop'?SHOP:8
  s={live:base(),draft:base(),stamina:104,earned:15,level:2,free:true,selected:2,credit:{change:false,reset:false},undo:null,
    pending:null,message:'',paid:'',payment:null,error:'',busy:false}
  if(v==='empty'){s.level=1;s.earned=10}
  if(v==='readonly'){s.level=1;s.earned=10}
  if(v==='overflow'){s.level=30;s.earned=120}
  if(v==='spent')s.free=false
  if(v==='free')s.draft.reset='free'
  if(v==='paid'){s.free=false;s.credit.reset=true;s.paid='reset';s.draft.reset='paid';current='gladiator';tabIndex=8}
  if(v==='choose')s.credit.change=true
  if(v==='payment')s.payment='reset'
  if(v==='payerror')s.error='Payment failed. Nothing was charged. Try again.'
  if(v==='cancelled')s.message='Payment cancelled on PayPal. Nothing was charged.'
  if(v==='confirm'||v==='pending'){s.draft.points=[2,2,5,2,4];if(v==='pending')s.pending=clone(s.draft)}
  if(v==='conflict')s.conflict=true
  if(params?.has('menu')){
    const i=Number(params.get('tab'))
    if(i>=0&&i<tabNames().length)tabIndex=i
  }
}
const jump=(id,i)=>{by('toast').hidden=true;current=id;tabIndex=i;paint(true)}
const plan=()=>jump('gladiator',8)
const shop=()=>{s.message='';jump('shop',SHOP)}
const nameLine=()=>`Aster · Level ${s.level} · ${upper(s.live.cls)}`
const bonusLine=cls=>`<span class="gold">${classes[cls].bonus}</span>`
const cost='Price to set'
function product(k){
 const change=k==='change',owned=s.credit[k],pending=s.payment===k
 const label=pending?'Check payment':owned?(change?'Choose a class':'Use points reset'):change?'Compare classes':'Buy points reset'
 return `<article class="card product stack">
   <div class="product-art ${k}">${(change?['berserker','guardian','duelist']:['sword','boots-light','hp','stamina','bow']).map((ic,i)=>icon(ic,i===(change?1:2)?56:36)).join('')}</div>
   <div class="between"><h3>${names[k]}</h3><strong class="gold">${owned?'1 available':cost}</strong></div>
   <p>${change?'Pick a different class. Keep your level, gear, gold and placed points.':'Move your earned points between attributes once. Your class stays the same.'}</p>
   ${pending?'<p role="status" class="gold">Payment pending · PayPal is checking this payment.</p>':''}
   ${button('buy-'+k,label,()=>pending?finishPayment(k):change?chooseClass():owned?enableReset('paid'):checkout(k),'primary',ro()||!!s.payment&&!pending)}
  </article>`
}
function shopPage(){
  return {body:`<div class="between shop-head"><div class="line">${icon(s.live.cls,34)}<strong class="shop-name">Aster · ${upper(s.live.cls)}</strong></div>${button('return-plan','Plan a build ›',plan,'gold')}</div>
   ${s.message||s.error?`<div role="status" class="${s.error?'danger':'good'}">${s.error||s.message}</div>`:''}
   <div class="grid products">${product('change')}${product('reset')}</div>
   <div class="row">${icon('training',30)}<div class="grow"><b>${s.free?'One free reset available':'Free reset used'}</b>
    <p>${s.free?'Plan a build includes a free reset. You can use it before buying another.':'Use a purchased reset to move points you’ve already placed.'}</p></div>
    ${s.free?button('shop-free','Use free reset (once)',()=>enableReset('free'),'gold',ro()):''}</div>`}
}
function checkout(k){
 const chosen=k==='change'&&s.picked?`<h3>${upper(s.live.cls)} → ${upper(s.picked)}</h3>`:''
 modal('Buy '+names[k].toLowerCase()+'?',`${chosen}<div class="row">${icon(k==='reset'?'training':s.picked,38)}<strong class="grow">${names[k]} × 1</strong><b class="gold">${cost}</b></div>
   <p>${k==='change'?'Your level, gear, gold and attribute points stay. You can review the new class before it takes effect.':'Move points once in Plan a build. Keep your class. A purchase does not use up your free reset.'}</p>
   <p>Payment uses PayPal. In this offline review no payment is made.</p>
   <div class="line">${act('Cancel',()=>{s.message='Purchase cancelled.';paint()})}${button('checkout','Continue to PayPal',()=>{
    s.payment=k;s.error='';s.message='';shop()
    modal('Confirming your payment',`<p>PayPal is checking this payment. You can close the shop and come back.</p>
     <div class="line">${act('Cancel payment',()=>{s.payment=null;s.message='Payment cancelled on PayPal. Nothing was charged.';paint()})}
     ${button('check-payment','Check payment',()=>finishPayment(k),'primary')}</div>`)
   },'primary')}</div>`)
}
function finishPayment(k){
 s.payment=null;s.credit[k]=true;s.paid=k
 s.message='✓ Payment confirmed. A receipt is in Messages.'
 paint()
 if(k==='reset'){
  enableReset('paid')
  if(innerWidth<701)toast('Payment confirmed. Points reset ready.')
  return
 }
 modal('Class change available',`<p class="good">${s.message}</p><p>${s.picked?'Review your choice in Plan a build.':'Choose your new class when ready.'}</p>
  <div class="line">${act('Later',closeModal)}${button('review-class',s.picked?'Review '+upper(s.picked):'Choose a class',()=>s.picked?classConfirm(s.picked):chooseClass(),'primary')}</div>`)
}
function chooseClass(){
 modal('Choose a class',`<p>${nameLine()} · Rare Spear · 100 gold</p>
   ${Object.entries(classes).map(([k,data])=>`<article class="card stack class-choice">
     <div class="line">${icon(k,40)}<div class="grow"><h3>${upper(k)}</h3><p>${bonusLine(k)}</p></div>
      ${button('pick-'+k,k===s.live.cls?'Current':'Choose',()=>{s.picked=k;classConfirm(k)},'gold',k===s.live.cls||ro(),`aria-label="${k===s.live.cls?'Current class':'Choose'} ${upper(k)}"`)}</div>
      <p>${data.desc}</p></article>`).join('')}
   <p>Keep your level, gear, gold and points. ${s.credit.change?'1 class change available.':cost+'.'}</p>`)
}
function classConfirm(k){
 const owned=s.credit.change
 modal('Change to '+upper(k)+'?',`<div class="line">${icon(s.live.cls,40)}<h3>${upper(s.live.cls)} → ${upper(k)}</h3>${icon(k,40)}</div>
  <p>${bonusLine(k)} · ${classes[k].desc}</p>
  <div class="card stack"><strong>What stays</strong><p>Level ${s.level} · Gear including your rare Spear · 100 gold · ${s.earned} earned points</p></div>
  <p>${owned?'Review your stats and queue the build. One class change is used when it takes effect.':'You need one class change from the Supporter shop. '+cost+'.'}</p>
  <div class="line">${act('Back',chooseClass)}${button('choose-confirm',owned?'Confirm class':'Buy class change',()=>{
    if(!owned)return checkout('change')
    s.draft.cls=k;s.undo=null;s.message='Class change ready. Review the stats before queuing.';plan()
  },'primary')}</div>`)
}
function enableReset(kind){
 s.draft.reset=kind;s.undo=null
 s.message=kind==='free'?'Free reset on. Lower an attribute to take points back.':'Points reset ready. Lower an attribute or clear all five.'
 plan()
}
function cancelReset(){
 s.draft.reset=null;s.draft.points=[...(s.pending&&!s.pending.reset?s.pending:s.live).points]
 s.undo=null;s.message='Reset cancelled. Your points are back.';paint()
}
function change(index,wanted){
 const a=s.draft.points,lo=s.draft.reset?0:s.live.points[index],hi=a[index]+remaining()
 const n=Math.max(lo,Math.min(hi,Math.trunc(wanted)))
 if(ro()||!Number.isFinite(n))return
 s.selected=index;s.undo=null;s.message=lo>wanted?'Already placed. Use a reset to go lower.':wanted>hi?'Reached your available points.':''
 const old=stats(s.draft)
 a[index]=n
 if(!s.message&&index===0&&old[2][1]===stats(s.draft)[2][1]){
   s.message='Damage rounds to whole hits.'
 }
 if(innerWidth<701){
  if(s.message)toast(s.message)
  else by('toast').hidden=true
 }
}
function suggest(){
 const d=s.draft
 if(s.undo){d.points=s.undo;s.undo=null;s.message='Suggestion undone.';paint();return}
 s.undo=[...d.points]
 const share=classes[d.cls].split,left=remaining()
 const allocation=share.map(x=>Math.floor(x*left/10))
 share.map((value,i)=>({i,value,r:value*left%10})).sort((a,b)=>b.r-a.r||b.value-a.value||a.i-b.i)
   .slice(0,left-sum(allocation)).forEach(({i})=>allocation[i]++)
 d.points=d.points.map((v,i)=>v+allocation[i])
 s.message='Suggested split applied.';paint()
}
function clear(){
 s.undo=null
 s.draft.points=s.draft.reset?[0,0,0,0,0]:[...s.live.points]
 s.message='Points returned to the pool.';paint()
}
function stats(build){
 const [str,agi,vit,end,pre]=build.points,table=spearStats[build.cls]
 const [hit,arenaHit]=table.damage[build.stance][str]
 const n=(x,places=2)=>+x.toFixed(places)
 return [
  ['Health',table.health[vit]],['Arena health',table.arenaHealth[vit]],
  ['Damage',hit],['Arena damage',arenaHit],
  ['Attack speed',table.intervalMs[agi],' s',v=>n(v/1000,3),-1],
  ['Arena speed',table.arenaIntervalMs[agi],' s',v=>n(v/1000,3),-1],
  ['Armor',table.armor,'',v=>v||'None'],['Arena armor',table.arenaArmor,'',v=>v+' · '+table.arenaBlocks+'%'],
  ['Aim · Arena',table.aim,'%',v=>'+'+n(v*100)],
  ['Critical chance',table.critical[pre],'%',v=>n(v*100,3)],
  ['Critical damage',table.criticalDamage[pre],'%',v=>'+'+n((v-1)*100,2)],
  ['Max stamina',table.maxStamina[end]],['Stamina after',Math.min(s.stamina,table.maxStamina[end])],
  ['Load',table.capacity[end],'',v=>table.load+' / '+n(v)],
  ['Efficiency',table.efficiency,'%',v=>n(v*100)]
 ]
}
function liveStats(){
 const before=stats(s.live),after=stats(s.draft)
 return `<table class="live"><thead><tr><th>${icon('spear',22)} Live stats</th><th>Before</th><th>After</th></tr></thead>
  <tbody>${before.map(([label,value,suffix='',fmt=v=>v,dir=1],i)=>{
    const next=after[i][1],delta=(next-value)*dir
    return `<tr class="${delta>0?'gain':delta<0?'loss':''}"><th scope="row">${label}</th>
      <td>${fmt(value)}${suffix}</td><td>${delta?`<b aria-label="${delta>0?'better':'worse'}">${next>value?'▲':'▼'}</b> `:''}${fmt(next)}${suffix}</td></tr>`
  }).join('')}</tbody></table>`
}
function editPlan(){
 const d=s.draft,cls=classes[d.cls]
 modal('Class and battle plan',`<div class="line">${icon(d.cls,42)}<div class="grow"><h3>${upper(d.cls)}</h3>${bonusLine(d.cls)}</div></div>
  <p>${cls.desc} ${cls.tip}</p><p>Suggested per 10 · ${cls.split.map((v,i)=>v?labels[i]+' '+v:'').filter(Boolean).join(' · ')}</p>
  <div class="line">${isChange()?act('Cancel class change',()=>{d.cls=s.live.cls;s.message='Class change kept for later.';paint()}):''}
    ${button('class-shop',s.credit.change?'Choose a class':'Supporter shop ›',s.credit.change?chooseClass:shop,'gold',ro())}</div>
  <label class="between">Stance<select id="stance">${options(['balanced','offensive','defensive'],d.stance)}</select></label>
  <label class="between">Health potion<select id="potion">${options(['Never drink one','Below 25% health','Below 40% health','Below 60% health'],d.potion)}</select></label>
  <label class="between">Target priority<select id="target">${options(['Lowest health','Hardest hitter','Fastest attacker'],d.target)}</select></label>
  <p>Priority applies in multi-enemy dungeons. Drink at most one health potion per fight while supplies last.</p>
  <div class="line">${act('Cancel',closeModal)}${button('plan-save','Update preview',()=>{
    for(const k of ['stance','potion','target'])d[k]=by(k).value
    paint()
  },'primary',ro())}</div>`)
}
function moreOptions(){
 const r=s.draft.reset
 modal('Build options',`<div class="line">${icon('spear',34)}<div><strong>${nameLine()}</strong><p>Spear · Rare · Level 1</p></div></div>
   ${act('Class and battle plan',editPlan)}
   ${button('suggest-more',s.undo?'Undo':'Suggested for '+upper(s.draft.cls),suggest,'',ro()||!s.undo&&!remaining())}
   ${button('clear',r?'Take all points back':'Clear new points',clear,'',ro())}
   ${resetButton('more')}
   <p>${r?'A reset is used only if an attribute drops below the active build when this plan takes effect.':s.free?'You can move points once for free. Your class stays the same.':'Free reset used. Buy another in the Supporter shop.'}</p>
   ${s.pending?act('Cancel pending build',cancelPending,'danger'):''}
   ${button('open-store','Supporter shop ›',shop,'gold')}
   ${details('How the stats work',labels.map((l,i)=>`<p><strong>${l}</strong> · ${attributes[i]}</p>`).join('')+
    '<p>Armor comes from gear. Arena armor includes the share of a hit it blocks. Aim shows the weapon’s Arena hit bonus. Speed is time between attacks. Shorter is faster.</p>')}`)
}
function resetButton(suffix){
 const r=s.draft.reset
 return button('reset-'+suffix,r?'Cancel '+(r==='free'?'free reset':'points reset'):s.free?'Use free reset (once)':s.credit.reset?'Use points reset':'Buy points reset ›',
   ()=>r?cancelReset():s.free?enableReset('free'):s.credit.reset?enableReset('paid'):shop(),'gold',ro())
}
function controls(i,mobile){
 const id=(mobile?'m':'d')+i,v=s.draft.points[i],min=s.draft.reset?0:s.live.points[i],max=v+remaining()
 const step=(key,n)=>button(key+id,n===-1?'−':n===1?'+1':'+5',()=>{
  change(i,s.draft.points[i]+n);paint()
 },'step',ro()||(n<0?v<=min:!remaining()),`aria-label="${labels[i]} ${n===-1?'minus one':'plus '+n}" data-step="${n}" data-index="${i}"`)
 return `<div class="step-row" id="step-${id}">
  <span class="attribute">${mobile?'':icon(glyphs[i],24)} ${labels[i]}</span>
  ${s.draft.reset?step('minus',-1):''}
  <input type="number" min="${min}" max="${max}" value="${v}" inputmode="numeric" data-attribute="${i}" aria-label="${labels[i]} points" ${ro()?'disabled':''}>
  ${step('one',1)}${step('five',5)}</div>`
}
function countText(){
 const left=remaining()
 return left?`${left} of ${s.earned} left`:`All ${s.earned} spent`
}
function planner(){
 const d=s.draft,r=d.reset,canClear=r&&sum(d.points)>0
 const hint=ro()?'Read-only · This preview cannot change your build.':s.conflict?'Your build changed. Reload before queuing.':s.message||
   (r?'Lower a value or take all points back.':remaining()?'Adding points is free.':'No unspent points. Use a reset to move points.')
 const title=s.pending?'Revise pending build':r?r==='free'?'Free reset':'Points reset':'Plan a build'
 const mobileControls=`<div class="compact-steps"><div class="select-stat">${labels.map((n,i)=>button('select-'+i,
  `<span>${n.slice(0,3)}</span><b>${d.points[i]}</b>`,()=>{s.selected=i;paint()},'',false,`aria-pressed="${s.selected===i}" aria-label="${n} · ${d.points[i]} points"`)).join('')}</div>${controls(s.selected,true)}</div>`
 const buttons=`<div class="between build-dock">
   <div class="line"><span class="wide-step">${resetButton('dock')}</span>${button('build-options','More',moreOptions)}
   ${button('to-shop',icon('menu-shop',22)+' Shop',shop,'gold')}</div>
   <div class="line">${s.pending?button('cancel-pending','Cancel pending',cancelPending,'danger'):''}
   ${s.conflict?button('reload-build','Reload',()=>state('normal'),'primary'):button('queue','Queue build',queue,'primary',ro()||s.busy)}</div></div>`
 const slim=`<div class="between mini-top"><b class="gold" id="remaining" role="status">${countText()}</b>
  <div class="line">${s.free&&!r&&!s.pending?button('mini-free','Free reset',()=>enableReset('free'),'gold',ro()):''}${button('mini-action',s.undo?'Undo':canClear?'Take all back':remaining()?'Suggested':'Details',()=>s.undo?suggest():canClear?clear():remaining()?suggest():moreOptions(),'gold',ro())}</div></div>`
 return {title:'My gladiator',heading:title,
  body:`<div class="build-layout">
    <div class="card editor">
      <div class="between fighter-line"><div class="line">${icon(d.cls,38)}<div><h3>Aster · ${upper(d.cls)}</h3><p>${bonusLine(d.cls)}</p></div></div>${button('battle-plan',icon('battle-plan',24),editPlan,'',false,'aria-label="Class and battle plan" title="Class and battle plan"')}</div>
      <div class="between wide-step"><strong id="remaining-wide" class="gold" role="status">${countText()}</strong>
      ${button('suggest',s.undo?'Undo':canClear?'Take all back':'Suggested for '+upper(d.cls),()=>s.undo?suggest():canClear?clear():suggest(),'',ro()||!r&&!s.undo&&!remaining())}</div>
      <div class="wide-step steps">${labels.map((_,i)=>controls(i,false)).join('')}</div>
      <div class="compact-steps">${slim}</div>${mobileControls}
      <p class="build-hint ${s.conflict?'danger':''}" role="status">${hint}</p>
    </div>
    <div class="card numbers">${liveStats()}</div>
   </div>`,dock:buttons}
}
function cancelPending(){
 modal('Cancel pending build?',`<p>Keep your current build. Any reserved reset or class change stays available.</p>
  <div class="line">${act('Keep build',closeModal)}${act('Cancel pending build',()=>{s.pending=null;s.draft=clone(s.live);s.message='Pending build cancelled.';s.undo=null;paint()},'danger')}</div>`)
}
function queue(){
 if(ro()||s.conflict||s.busy)return
 by('toast').hidden=true
 const d=s.draft
 const resetUsed=hasReset()
 modal('Queue build?',`<div class="line">${icon(d.cls,38)}<h3>${isChange()?upper(s.live.cls)+' → ':''}${upper(d.cls)} · ${upper(d.stance)}</h3></div>
   <p>Level ${s.level} · Rare Spear · 100 gold · ${countText()}</p>
   <div class="card stack">${labels.map((label,i)=>`<div class="between"><span>${label}</span><b>${s.live.points[i]} → ${d.points[i]}</b></div>`).join('')}</div>
   <p>${isChange()?'Uses one class change. ':''}${resetUsed?'Uses your '+(d.reset==='free'?'one free':'purchased')+' reset. ':d.reset?'Your reset stays available. ':''}
   Takes effect next slot. Cancel or revise it until then. A fight underway keeps its plan.</p>
   <div class="line">${act('Cancel',closeModal)}${button('confirm-queue','Queue build',()=>{
     if(s.fail){s.fail=false;modal('Could not queue build',`<p>Your points are still here.</p>${act('Try again',queue)}`);return}
     s.pending=clone(d);if(!resetUsed)s.pending.reset=null
     s.draft=clone(s.pending);s.undo=null;s.message='Queued for next slot.';paint()
     modal('Build queued',`<p>Changes take effect next slot. You can still revise or cancel them.</p>
      <div class="line">${act('Revise pending build',closeModal)}${button('apply-slot','Preview next slot',apply,'primary')}</div>`)
   },'primary')}</div>`)
}
function apply(){
 const d=s.pending
 if(d.reset==='free')s.free=false
 if(d.reset==='paid')s.credit.reset=false
 if(d.cls!==s.live.cls)s.credit.change=false
 s.stamina=Math.min(s.stamina,spearStats[d.cls].maxStamina[d.points[3]])
 s.pending=null;d.reset=null;s.live=clone(d);s.draft=clone(d)
 s.message='Build active · '+upper(d.cls)+' · Level '+s.level+' · 100 gold'
 paint()
 if(innerWidth<701)toast(s.message)
}
function render(){
 const tabs=tabNames(),i=tabIndex
 const other=()=>pages[current].render(i,Object.assign(states[current]??={},{state:'normal'}))
 const isShop=current==='shop',isPlan=!isShop&&i===8
 const view=variant==='loading'?{body:loadingCard(tabs[i].toLowerCase())}
  :variant==='error'?{body:errorCard(tabs[i].toLowerCase(),()=>{variant='normal';paint(true)})}
  :isShop&&i===SHOP?shopPage():isPlan?planner():{body:other()}
 if(isShop&&i===0)view.body=act('Class change and points reset ›',shop,'main-action')+view.body
 if(!isShop&&i===3&&!['loading','error'].includes(variant)){
   const left=s.earned-sum((s.pending||s.live).points)
   view.body=`<div class="grid"><article class="card stack"><div class="line">${icon(s.live.cls,38)}<h3>${nameLine()}</h3></div>
     ${bonusLine(s.live.cls)}${labels.map((label,j)=>`<div class="between"><span>${label}</span><strong>${s.live.points[j]}</strong></div>`).join('')}
     <p>${left?left+' points to spend':'Change where your points go'}</p>
     ${button('spend-points',left?'Spend points ›':'Plan a build ›',plan,'primary',ro())}
     ${button('practice','Practice fight',()=>modal('Practice fight',`<p>Try your active build against the training dummy. Nothing is saved.</p>${act('Watch sample bout',()=>playSample(2,'Practice'))}`))}</article>
     <div class="card numbers"><table class="live"><thead><tr><th>${icon('spear',24)} Rare Spear</th><th>Current</th></tr></thead><tbody>
     ${stats(s.live).map(([name,x,u='',fmt=v=>v])=>`<tr><th scope="row">${name}</th><td>${fmt(x)}${u}</td></tr>`).join('')}</tbody></table></div></div>`
 }
 if(!isShop&&i===0&&s.free&&!ro())view.body=`<div class="row"><b class="grow">One free reset</b>${button('overview-reset','Plan a build with it ›',()=>enableReset('free'),'gold',ro())}</div>`+view.body
 const heading=view.heading||tabs[i]
 const top=pageHead(heading+(isPlan?` <span class="phone-class">· ${upper(s.draft.cls)}</span>`:''),sectionTurn(tabs,i))
 return {title:isShop?'Supporter shop':'My gladiator',...view,
   strip:top+sectionTabs(tabs.map(x=>shortLabels[x]||x),i,tabs),canBack:isShop||i!==8}
}
// Hold to repeat without replacing the button until the pointer is released.
let hold
function stopHold(){
 if(!hold)return
 clearTimeout(hold.timer)
 if(hold.repeat)paint()
 hold=null
}
document.addEventListener('pointerdown',e=>{
 const b=e.target.closest('[data-step]')
 if(!b||b.disabled||e.button!==0)return
 stopHold()
 const i=Number(b.dataset.index),step=Number(b.dataset.step)
 const repeat=()=>{
  if(!hold||!b.isConnected)return stopHold()
  hold.repeat=true
  change(i,s.draft.points[i]+step)
  document.querySelectorAll('[data-attribute="'+i+'"]').forEach(f=>f.value=s.draft.points[i])
  $('.numbers').innerHTML=liveStats()
  for(const selector of ['#remaining','#remaining-wide'])$(selector).textContent=countText()
  if(step>0?remaining():s.draft.points[i]>0)hold.timer=setTimeout(repeat,120)
 }
 hold={timer:setTimeout(repeat,450)}
})
for(const type of ['pointerup','pointercancel'])document.addEventListener(type,stopHold)
window.addEventListener('blur',stopHold)
document.addEventListener('focusin',e=>{if(e.target.matches('[data-attribute]'))e.target.select()})
document.addEventListener('input',e=>{
 const f=e.target
 if(!f.matches('[data-attribute]')||!f.value)return
 const i=+f.dataset.attribute
 change(i,Number(f.value))
 $('.numbers').innerHTML=liveStats()
 for(const selector of ['#remaining','#remaining-wide'])$(selector).textContent=countText()
 $('.build-hint').textContent=s.message
 // Do not replace a field under the cursor or move focus while a second digit is being typed.
 document.querySelectorAll('[data-step]').forEach(b=>{
   const j=+b.dataset.index
   b.disabled=ro()||(+b.dataset.step>0?!remaining():s.draft.points[j]===0)
 })
})
document.addEventListener('focusout',e=>{
 if(!e.target.matches('[data-attribute]'))return
 const f=e.target
 if(f.value==='')change(+f.dataset.attribute,0)
 f.value=s.draft.points[+f.dataset.attribute]
 setTimeout(()=>{if(current==='gladiator'&&tabIndex===8&&!$('dialog[open]')&&!document.activeElement.matches('[data-attribute]'))paint()},125)
})
runStudy({
 name:'My gladiator',ids:['gladiator','shop'],reset,render,
 cases:{normal:'Level up',shop:'Shop',choose:'Pick a class',free:'Free reset',paid:'Paid reset',spent:'Free used',payment:'Payment pending',payerror:'Payment error',cancelled:'Cancelled',pending:'Queued',conflict:'Conflict',refused:'Queue error'},
 turn:i=>{by('toast').hidden=true;tabIndex=i},back:()=>{if(current==='gladiator'&&tabIndex===8)return false;plan();return true},
 phone:()=>({menu:current}),
 captures:{attributes:'Attributes and stats',gear:'Worn equipment',character:'Class bonuses',shop:'Supporter shop','old/gladiator-build':'Plan a build'},
 before:()=>current==='shop'?'shop':tabIndex===4?'gear':tabIndex===0?'character':'attributes',
 afterState:v=>{if(v==='confirm')queue();if(v==='choose')chooseClass();s.fail=v==='refused'}
})
})()
