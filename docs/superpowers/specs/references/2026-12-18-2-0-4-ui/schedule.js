// sched204 · Offline study. All plan and party changes live only in this window.
;(()=>{
  const phases=['Morning','Afternoon','Evening']
  const tabs=pages.schedule.tabs
  const groups={all:'All',camp:'Camp',trip:'Expeditions',dungeon:'Dungeons',special:'Bookings'}
  // v4 preview data. Reward arrays are [XP, gold, Salvage, gear tier, gear %].
  // Dungeon totals include 3 rooms + boss. Gear % on dungeon rows is for the boss chest.
  const list={}
  function add(id,name,group,level,cost,info={}){
    list[id]={id,name,group,level,cost,foes:[],sprites:[],...info}
  }
  add('training','Training','camp',1,20)
  add('rest','Rest','camp',1,0)
  add('arena','Arena','camp',1,25)
  const depths={
    15:['Flooded steps|Silt Guard|Stillwater gallery|The Undertow',29,[625,34,6,15,80]],
    20:['Cinder landing|Kiln Warden|Ember gallery|The Coal Crown',33,[870,43,8,20,85]],
    25:['Glass stair|Shale Warden|Echo span|The Hollow Gale',37,[1170,53,10,25,90]],
    30:['Sunless landing|Vault Warden|Stillforge bridge|The Last Lantern',41,[1500,63,12,30,100]]
  }
  function delve(depth){
    const [names,start,pay]=depths[depth]
    return {depth,foes:names.split('|'),sprites:[0,1,2,3].map(i=>start+i),pay}
  }
  add('deep','The Deep','special',15,45,delve(15))
  function roster(id){
    const sprites=scheduleRaids.cards[id].foes
    return {sprites,foes:sprites.map(key=>scheduleRaids.foes[key].name)}
  }
  add('aerie','The Cinder Aerie','special',30,40,{
    ...roster('cinder-aerie'),
    pay:[0,60,8,30,40],challengePay:[0,60,8,30,55]})
  add('raid','Ironwake Redoubt','special',27,60,{
    ...roster('ironwake-redoubt'),
    pay:[1250,75,8,27,60]})
  function expedition(id,name,level,names,sprites,xp,gold,salvage,chance,story){
    add(id,name,'trip',level,30,{foes:names.split('|'),sprites,pay:[xp,gold,salvage,level,chance],story})
  }
  expedition('woodland','Woodland Path',1,'Dire Wolf|Timber Wolf|Dire Wolf',[0,1,0],30,4,1,10,'Track a wolf pack through the trees.')
  expedition('outpost','Ruined Outpost',5,'Outpost Raider|Raider Archer|Outpost Raider',[2,3,2],75,10,2,15,'Fight past the raiders guarding the ruined gates.')
  expedition('mountain','Mountain Pass',10,'Rock Troll|Frost Troll|Rock Troll',[4,5,4],150,18,3,20,'Cross the snowy pass guarded by trolls.')
  expedition('slatewater-ford','Slatewater Ford',15,'Reed crawler|Ford scavenger|Slateback',[6,7,8],300,20,3,40,'Wade through the reeds and face the Slateback.')
  expedition('cinderstep-pass','Cinderstep Pass',20,'Coal runner|Kiln prowler|Ashback',[9,10,11],500,25,4,39,'Follow the trail past the kilns to the Ashback.')
  expedition('stormglass-ridge','Stormglass Ridge',25,'Ridge prowler|Glasshorn|Gale stalker',[12,13,14],750,30,5,39,'Hunt the Gale stalker along the crystal ridge.')
  expedition('sunbreak-summit','Sunbreak Summit',30,'Crest runner|Sunhorn|Summit sentinel',[15,16,17],950,35,6,45,'Climb the last stretch and take on the sentinel.')
  function dungeon(id,name,level,through,names,sprites,pay,hardHint,challengePay){
    add(id,name,'dungeon',level,40,{through,foes:names.split('|'),sprites,pay,hardHint,challengePay})
  }
  dungeon('wolf-den','Wolf Den',3,8,'Timber wolf|Dire wolf|Stalker|Alpha of the Den',[1,0,1,0],[142,24,5,1,100],'The Alpha attacks faster below half Health.')
  dungeon('raider-stronghold','Raider Stronghold',7,12,'Raider|Raider brute|Raider archer|Raider Warlord',[2,2,3,2],[336,45,9,5,100],'The Warlord attacks faster below half Health.')
  dungeon('troll-hall','Troll Hall',12,30,'Rock troll|Frost troll|Troll shaman|Troll King',[4,5,5,4],[1070,129,22,10,100],'The Troll King attacks faster below half Health.')
  dungeon('siltgate-cistern','Siltgate Cistern',17,21,'Silt Runner|Gate Guard|Watercaller|The Sluicekeeper',[18,19,20,21],[1195,120,18,17,65],'The Sluicekeeper sweeps more often.',[1302,120,21,17,100])
  dungeon('ashvault-foundry','Ashvault Foundry',22,26,'Coal Runner|Kiln Guard|Embercaster|The Bellows Heart',[9,22,23,24],[1220,128,20,22,65],'The Bellows Heart hits the whole party sooner.',[1315,128,23,22,100])
  dungeon('skychain-bastion','Skychain Bastion',27,30,'Chain Runner|Anchor Guard|Windcaller|The Chain Marshal',[25,26,27,28],[1255,136,22,27,65],'The Chain Marshal sweeps more often and targets the weakest.',[1332,136,25,27,100])
  const examples={
    1:['Sword','Spear'],5:['Axe','Bow'],10:['Spear','Sword'],15:['Slatewater Axe','Reedstring Bow'],
    17:['Siltgate Blade','Canal Pike'],20:['Cinderstep Axe','Embercord Bow'],22:['Bellows Blade','Ashvault Spear'],
    25:['Stormglass Axe','Ridgewire Bow'],27:['Chainward Blade','Skychain Spear'],30:['Sunbreak Blade','Horizon Bow']
  }
  const kind=c=>({training:'Practice yard',rest:'Camp',arena:'Arena',deep:'Solo delve',aerie:'Party only',raid:'Raids'}[c.id]|| (c.group==='trip'?'Expedition':'Dungeon'))
  const special=c=>c.group==='special'
  const partySite=c=>['aerie','raid'].includes(c.id)
  const solo=c=>c.group!=='dungeon'&&!partySite(c)
  const pick=(id,extra={})=>({id,...(id==='aerie'?{challenge:true}:{}),...(id==='deep'?{depth:15}:{}),...extra})
  const cardFor=choice=>({...list[choice.id],...choice,...(choice.depth?delve(choice.depth):{})})
  const titleFor=c=>list[c.id].name+(c.depth?' · Depth '+c.depth:'')+(c.hard?' · Hard':'')+(c.challenge?' · Party challenge':'')
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
  const join=(arr,f)=>arr.map(f).join('')
  const num=n=>n.toLocaleString('en-US')
  const art=c=>`<canvas class="vista" aria-hidden="true" width="216" height="106" data-site="${c.id}" data-foe="${c.sprites.at(-1)??''}" data-boss="${c.group==='dungeon'||c.id==='deep'}"></canvas>`
  const notice=(line,style='')=>`<p class="notice ${style}" role="status">${line}</p>`
  const ask=(title,body,label,fn,style='primary')=>modal(title,body+`<div class="line">${act('Cancel',closeModal)}${act(label,fn,style)}</div>`)
  const storeKey=(day,phase)=>3*day+phase
  const time=(phase,d=0)=>{
    const minutes=180+phase*80+d*240
    return `${Math.floor(minutes/60)%12||12}:${String(minutes%60).padStart(2,'0')} ${minutes>=720?'PM':'AM'}`
  }
  const dayLabels=['Today','Next game day','In 2 game days','In 3 game days']
  let s
  const levelLocked=c=>s.level<(c.depth||c.level)
  const readOnly=()=>variant==='readonly'
  const currentPlan=()=>s.active?'Rotation':'Regular schedule'
  const planName=()=>tabIndex===1?dayLabels[s.date]:tabIndex===2?'Rotation · Day '+(s.day+1):'Regular schedule'
  const baseFor=d=>s.rotation&&(d>0?s.next??s.active:s.active)
    ?{rows:s.rotation[(d-(s.next===true&&d>0?1:0))%3],name:'Rotation day '+((d-(s.next===true&&d>0?1:0))%3+1)}
    :{rows:s.saved,name:'Regular schedule'}
  const entry=(d,i)=>s.once[storeKey(d,i)]||baseFor(d).rows[i]
  const booked=(d,i)=>!d&&s.booking&&(i===1||i===2&&s.booking.id==='raid')
  const slotRow=i=>tabIndex===0?s.plan[i]:tabIndex===1?entry(s.date,i):(s.draft||s.rotation)[s.day][i]
  const atNext=()=>tabIndex===0||tabIndex===1&&!s.date
  function options(){
    const phase=s.picker.phase
    return Object.values(list).filter(c=>{
      if(c.id==='arena')return phase===2
      if(c.group==='dungeon')return phase===1
      if(special(c))return phase===1&&atNext()&&(tabIndex===0||s.level>=15&&!s.booking)
      return true
    })
  }
  const visible=()=>options().filter(c=>s.picker.group==='all'||c.group===s.picker.group)
  const selection=()=>cardFor(s.picker.choice)
  const fresh=id=>id==='deep'&&s.booking?.id==='deep'?{...s.booking}:id===slotRow(s.picker.phase).id?{...slotRow(s.picker.phase)}:pick(id)
  const nowId=()=>slotRow(s.picker.phase).id
  const source=()=>tabIndex===1?dayLabels[s.date]:tabIndex===0?'Regular':planName()
  function phaseTime(i){
    return time(i,tabIndex===1?s.date:!i?1:0)
  }
  // Forecast the unencumbered staged character. No stamina potions are set to auto-use.
  function warning(c,i){
    if(i===2&&c.id==='training'&&[0,1].every(n=>slotRow(n).id==='training'))
      return 'Third Training today. After two, you rest instead for free.'
    if(atNext()&&i===1&&s.low&&c.cost>12)
      return `Not enough stamina. You’ll have 12 and need ${c.cost}. You’ll rest instead.`
    return ''
  }
  function reset(value,params){
    const plan=['rest','woodland','arena'].map(id=>pick(id))
    s={level:30,plan,saved:structuredClone(plan),once:{},active:false,date:0,day:0,invited:true,roster:[],note:''}
    tabIndex=0
    let phase=1,id=null
    switch(value){
      case 'locked':s.level=25;id='aerie';break
      case 'newcomer':s.level=3;break
      case 'party':id='aerie';break
      case 'low':s.low=true;s.plan[0]=s.saved[0]=pick('training');id='woodland';break
      case 'third':s.plan[0]=s.plan[1]=s.saved[0]=s.saved[1]=pick('training');phase=2;id='training';break
      case 'once':tabIndex=1;s.once[1]=pick('siltgate-cistern',{challenge:true});phase=null;break
      case 'today':tabIndex=1;phase=null;break
      case 'confirm':s.plan[1]=pick('stormglass-ridge');phase=null;break
      case 'rotation':tabIndex=2;s.active=true;s.rotation=Array.from({length:3},()=>structuredClone(plan));s.rotation[1][1]=pick('troll-hall');phase=null;break
      case 'empty':tabIndex=2;phase=null;break
      case 'overflow':s.plan[1]=s.saved[1]=pick('skychain-bastion',{hard:true,challenge:true});s.long=true;phase=null;break
      case 'readonly':tabIndex=1;phase=null;break
      case 'loading':case 'error':case 'plan':phase=null;break
      case 'evening':phase=2;id='arena';break
      case 'deep':id='deep';break
      case 'raid':id='raid';break
      case 'weekly':id='deep';s.used=true;break
      case 'hard':id='skychain-bastion';s.level=27;break
      case 'conflict':s.plan[2]=pick('rest');s.conflict=true;phase=null;break
      case 'failed':s.fail=true;tabIndex=1;id='mountain';break
    }
    if(phase!==null){
      s.picker={phase,choice:id&&id!==slotRow(phase).id?pick(id):{...slotRow(phase)},big:!!id,group:'all',scroll:0,returnY:0}
      if(value==='hard')Object.assign(s.picker.choice,{hard:true,challenge:true})
    }
    if(params?.has('snapshot')){
      try{
        // Only take the review state from our own phone launcher.
        if(parent!==window) {
          const snapshot=JSON.parse(params.get('snapshot'),(key,v)=>typeof v==='string'?escapeText(v):v)
          s=snapshot.data;tabIndex=snapshot.tab
        }
      }catch{}
    }
  }


  function changePhase(phase,big=false,id,opener='slot-'+phase){
    s.note=''
    s.picker={phase,group:'all',choice:{...slotRow(phase)},big,opener,scroll:0,returnY:s.picker?.returnY??by('content').scrollTop}
    if(id)s.picker.choice=fresh(id)
    paint(true);focusOn(big?'#place':'#phase-'+phase)
  }
  function leavePicker(){
    const p=s.picker
    s.picker=null
    paint(true);by('content').scrollTop=p.returnY
    focusOn('#'+(p.opener||'slot-'+p.phase),true)
  }
  function openCard(id){
    const p=s.picker
    if(!p.big)p.scroll=by('content').scrollTop
    p.big=true
    if(p.choice.id!==id)p.choice=fresh(id)
    p.retry=false
    paint(true);focusOn('#place')
  }
  function tiles(){
    const p=s.picker
    p.big=false
    paint(true)
    by('content').scrollTop=p.scroll
    focusOn('#tile-'+p.choice.id,true)
  }
  function step(direction){
    const p=s.picker,items=visible()
    const next=items[items.findIndex(c=>c.id===p.choice.id)+direction]
    if(!next)return
    const focus=document.activeElement.id
    openCard(next.id)
    if(['prev-place','next-place'].includes(focus)&&!by(focus).disabled)focusOn('#'+focus)
  }
  function filterBy(group){
    const p=s.picker
    p.group=group;p.scroll=0
    const cards=visible()
    if(!cards.some(c=>c.id===p.choice.id))p.choice=fresh(cards[0].id)
    paint(true);focusOn(innerWidth<=700?'#filter':'#filter-'+group)
  }
  const segment=(id,text,on,fn,disabled=false,attrs='')=>button(id,text,fn,'',disabled,`aria-pressed="${on}" ${attrs}`)
  function phaseBar(){
    const p=s.picker
    return `<div class="phase-bar" role="group" aria-label="Time of day">${join(phases,(name,i)=>{
      const shut=tabIndex===1&&(booked(s.date,i)||!s.date&&i===0)
      return segment('phase-'+i,icon(name.toLowerCase(),21)+name,p.phase===i,()=>changePhase(i),!!shut,shut?'title="This slot has started or has a booking"':'')
    })}</div>`
  }
  function filterBar(){
    const counts=Object.entries(groups).map(([k,label])=>[k,label,options().filter(c=>k==='all'||k===c.group).length]).filter(t=>t[2])
    return `<div class="filters" role="group" aria-label="Activity type">${join(counts,([k,label,n])=>
      segment('filter-'+k,`${label} <span>${n}</span>`,s.picker.group===k,()=>filterBy(k)))}</div>
      <select id="filter" aria-label="Activity type">${join(counts,([k,label,n])=>`<option value="${k}" ${k===s.picker.group?'selected':''}>${label} (${n})</option>`)}</select>`
  }
  function toolbar(){
    const p=s.picker,items=visible(),n=items.findIndex(c=>c.id===p.choice.id)
    const count=`<div class="turn">${button('prev-place','‹',()=>step(-1),'',n===0,'aria-label="Previous activity"')}
      <span aria-live="polite">${n+1} / ${items.length}</span>${button('next-place','›',()=>step(1),'',n===items.length-1,'aria-label="Next activity"')}</div>`
    return `<div class="phone-phases"></div><div class="catalog-tools">
    ${p.big?`<div class="browse">${count}<span class="muted">${p.group==='all'?'All activities':groups[p.group]}</span></div>`:filterBar()}
    <div class="sizes" role="group" aria-label="Card size">${segment('tiles','<i class="squares"></i> Tiles',!p.big,tiles)}
    ${segment('big','<i class="single"></i> Big cards',p.big,()=>openCard(p.choice.id))}</div></div>`
  }
  function renderTile(c){
    const current=nowId()===c.id,locked=levelLocked(c),warn=warning(c,s.picker.phase)
    const mark=special(c)&&s.booking?.id===c.id?'✓ Booked':current?'✓ Current':locked?`<i class="lock"></i> Level ${c.level} needed`:`Lv. ${c.level}`
    const tag=warn?(warn.startsWith('Third')?'Training limit':'Low stamina'):kind(c)
    return button('tile-'+c.id,
      `<span class="thumbnail">${art(c)}<span class="rank-tag">${mark}</span></span>
       <span class="tile-title">${c.name}</span><span class="tile-meta"><span class="${warn?'danger':''}">${tag}</span>
       <span>${icon('stamina',16)}${c.cost||'Free'}</span></span>`,()=>openCard(c.id),
      'activity-tile'+(locked?' is-locked':'')+(current?' chosen':''),
      false,`aria-label="${c.name}, ${tag}, ${locked?'locked until level':'level'} ${c.level}, ${c.cost} base stamina. View details" ${current?'aria-current="true"':''}`)
  }
  function grid(){
    const items=visible(),p=s.picker
    const pages=prefs.lists==='pages'
    const size=innerWidth<=700?6:innerWidth<=1000?8:12
    const index=pages?Math.floor(items.findIndex(c=>c.id===p.choice.id)/size):0
    const more=pages&&items.length>size
    const body=`<div class="activity-grid">${join(pages?items.slice(index*size,(index+1)*size):items,renderTile)}</div>`
    const jump=n=>{p.choice=fresh(items[n*size].id);paint(true);focusOn('#tile-'+p.choice.id)}
    const pinned=tabIndex===1&&s.once[storeKey(s.date,p.phase)]
    const dock=more?`<div class="between">${button('prev-tile','‹ Previous',()=>jump(index-1),'',!index)}
    <span>Page ${index+1} / ${Math.ceil(items.length/size)}</span>${button('next-tile','Next ›',()=>jump(index+1),'',(index+1)*size>=items.length)}</div>`:pinned?
      `<div class="between"><span class="muted">One-time change · ${phases[p.phase]}</span>${button('reset-slot','Use '+baseFor(s.date).name,()=>clearOnce(p.phase))}</div>`:''
    return {body,dock}
  }
  function about(c){
    switch(c.id){
      case 'training':return 'Practise in the yard to earn an attribute point. You can train twice per game day, even at the point cap.'
      case 'rest':return 'Sit by the fire and recover all your stamina at the end of the slot.'
      case 'arena':return 'Fight three different opponents in your league. All bouts appear at minute 60. Rewards arrive at minute 80.'
      case 'aerie':return 'Fight through three rooms to reach Veyr. Bring tier 27 gear and use Frost against the dragon.'
      case 'raid':return 'Fight across the causeway in five stages. This raid takes your afternoon and evening. Pay stamina once.'
      case 'deep':return 'Survive four fights alone. Keep rewards from fights you win, even if you fall before the end.'
    }
    if(c.group==='trip')return c.story+' Win all three fights for loot. Health carries over between fights.'
    return 'Clear three rooms, then fight the boss. Form a party or let the game fill open seats.'+(c.id==='troll-hall'?' Bring medium or heavy armor.':'')
  }
  const getCap=()=>s.level===30?140:10+s.level*4
  function reward(c){
    if(!c.pay){
      const text={
        training:`${icon('training',24)} +1 attribute point · Limit ${getCap()} at level ${s.level}`,
        rest:`${icon('stamina',24)} Full stamina <span class="good">104 / 104</span>`,
        arena:`${icon('renown',24)} 5 renown per win · 1 per loss vs. players`
      }[c.id]
      return `<div class="loot"><small>${c.id==='arena'?'Regular Arena':c.id==='training'?'When Training runs below the cap':'At the end of the slot'}</small><div class="payout"><span>${text}</span></div><p>No items, gold or XP.</p></div>`
    }
    const reduced=s.level>c.through
    let [xp,gold,salvage,tier,chance]=c.challenge?c.challengePay:c.pay
    if(reduced){xp=Math.floor(xp/2);gold=Math.floor(gold/2);chance=tier<15?0:chance/2}
    const terms=partySite(c)?'Weekly chest':c.group==='trip'?'On victory':'Full clear'
    const itemLine=chance?`<div class="item-samples"><span class="muted">Examples</span>${join(examples[tier],name=>`<span>${icon(name.toLowerCase().replaceAll(' ','-'),24)}${name}</span>`)}</div>`:''
    return `<div class="loot"><small>${terms}${reduced?' · Reduced above level '+c.through:''}</small>
      <div class="payout"><span>${icon('money',21)}${gold} gold</span><span>${icon('xp',21)}${num(xp)} XP</span><span>${icon('salvage',21)}${salvage} Salvage</span></div>
      <p>${chance?`${c.group==='dungeon'?'Boss gear':'Gear'} · ${chance}% chance · Tier ${tier}${tier>=15?' · Bound':''}`:'No gear above level '+c.through}${s.level===30&&xp?' · XP capped':''}</p>${itemLine}</div>`
  }
  function opposition(c){
    if(!c.foes.length){
      const copy={
        arena:'Player bouts affect rating. Beating an NPC earns 1–2 renown and beating a bot earns 1. A loss to either gives none.',
        rest:'Rest costs nothing. A slot also becomes Rest if you lack stamina at departure.',
        training:'A third Training becomes Rest and costs no stamina. Training at the point cap still counts toward the daily limit.'
      }
      return `<div class="field-note"><small>${c.id==='arena'?'Opponents':'Good to know'}</small><p>${copy[c.id]}</p></div>`
    }
    const trip=c.group==='trip'
    return `<div class="encounters"><small>${trip?'Fights in order':c.id==='raid'?'Solo foes & boss':'Foes & boss'}</small>
    <div class="foes">${join(c.foes,(name,i)=>{
      const boss=!trip&&i===c.foes.length-1
      return `<div class="${boss?'major':''}"><canvas width="64" height="64" aria-hidden="true" data-foe="${c.sprites[i]}"></canvas>
        <span>${boss?'<b>Boss</b> ':''}${name}</span></div>`
    })}</div></div>`
  }
  function updateMode(edits){
    Object.assign(s.picker.choice,edits)
    s.picker.retry=false
    paint()
    if(innerWidth<=700)$('.modes')?.scrollIntoView({block:'center'})
  }
  function modes(c){
    const challenge=!!c.challenge
    const hardLock=c.id==='deep'?c.depth===30:c.level>=s.level&&variant!=='hard'
    let row='',hint=''
    if(c.id==='deep'){
      row+=`<div class="depths"><strong>Depth</strong>${join([15,20,25,30],n=>segment('depth-'+n,n,c.depth===n,()=>updateMode({depth:n,hard:false}),n>s.level||s.used,`aria-label="Depth ${n}${n>s.level?' · Level '+n+' needed':''}"`))}</div>`
      hint=hardLock?'Win this depth on Normal to unlock Hard.':c.hard?'The boss grows stronger during the fight. A win can give higher-rarity gear.':'One attempt a week across all depths and difficulties.'
      if(s.level<30)hint+=' Each depth needs the matching level.'
    }
    if(c.id==='deep'||c.group==='dungeon'){
      row+=`<div class="mode-pair">${segment('normal-mode','Normal',!c.hard,()=>updateMode({hard:false}),s.used&&c.id==='deep')}${segment('hard-mode','Hard',!!c.hard,()=>updateMode({hard:true}),hardLock||levelLocked(c)||s.used&&c.id==='deep')}</div>`
      if(c.group==='dungeon')hint=hardLock?'Win on Normal to unlock Hard.':c.hard?c.hardHint:''
    }
    if(c.challengePay){
      row+=c.id==='aerie'?`<div class="mode-pair">${segment('standard','Standard',!challenge,()=>updateMode({challenge:false}),levelLocked(c))}
        ${segment('challenge','Party challenge',challenge,()=>updateMode({challenge:true}),levelLocked(c))}</div>`:
        `<label class="check"><input type="checkbox" id="challenge" ${challenge?'checked':''} ${levelLocked(c)?'disabled':''}> Party challenge</label>`
      if(challenge)hint+=' Less recovery between rooms, better boss loot.'
    }
    if(c.id==='raid')hint='2 of 2 attempts left this week. Solo and party share one chest.'
    if(c.id==='arena')return `<div>${link('tournaments',0,'Tournament times')}</div>`
    return `${row?`<div class="modes">${row}</div>`:''}${hint?`<p>${hint.trim()}</p>`:''}`
  }
  function fullCard(){
    const c=selection(),p=s.picker
    const team=c.id==='raid'?'Solo or party':c.id==='aerie'?'Party of 2–3':solo(c)?'Solo':c.challenge?'Party · 2+ players':'Party · Auto-fill'
    const tag=c.id==='arena'?'Evening bouts':kind(c)+(special(c)?' · Next afternoon':'')
    const mode=c.id==='aerie'?c.challenge?'Party challenge':'Standard':c.id==='deep'?'Depth '+c.depth+(c.hard?' · Hard':' · Normal'):
      c.group==='dungeon'?(c.hard?'Hard':'Normal')+(c.challenge?' · Challenge':''):''
    const shortcut=mode?button('jump-mode',mode+' ↓',()=>{
      $('.modes').scrollIntoView({block:'center'})
      $('.modes button:not(:disabled)')?.focus({preventScroll:true})
    },'mode-link',!!(s.used&&c.id==='deep')):''
    const badge=special(c)&&s.booking?.id===c.id?'<span class="current-label">✓ Booked</span>':nowId()===c.id?'<span class="current-label">✓ Current</span>':''
    const body=`<article class="big-card" id="place" tabindex="-1" aria-label="${c.name}">
      <div class="landscape"><div class="poster">${art(c)}${badge}</div>${opposition(c)}</div>
      <div class="brief"><div><div class="kicker"><small>${tag}</small>${shortcut}</div><h2>${c.name}</h2></div>
      <div class="facts"><span>Level ${c.depth||c.level}</span><span>${icon('stamina',19)}${c.cost} base stamina</span><span>${team}</span></div>
      <p>${about(c)}</p>${reward(c)}${modes(c)}
      ${c.id==='aerie'?`<p>Invite friends or join from Choose party.</p>`:''}
      ${c.id==='raid'?details('Party foes',`<p>Gate sentries, Winch runner and guard, Floodwall sentry, Wall archer, Yard runner, Ironwake Captain and Yard archer. Then the Ironwake Keeper.</p>
        <small>Party only</small><div class="foes">${join(scheduleRaids.cards['ironwake-redoubt'].partyOnly,id=>
          `<div><canvas width="64" height="64" aria-hidden="true" data-foe="${id}"></canvas><span>${scheduleRaids.foes[id].name}</span></div>`)}</div>`):''}
      </div></article>`
    const lock=levelLocked(c),used=s.used&&c.id==='deep'
    const editingDeep=s.booking?.id==='deep'&&c.id==='deep'
    const clash=s.booking&&special(c)&&!editingDeep
    let message=warning(c,p.phase)||(
      special(c)?(c.id==='raid'?'4:20–7:00 AM · Replaces two slots':'4:20 AM · Replaces one afternoon'):
      tabIndex===1?`${dayLabels[s.date]} · This slot only`:tabIndex===2?planName()+' · Rotation draft':
      `${phases[p.phase]} · ${phaseTime(p.phase)} · Regular schedule`)
    if(!warning(c,p.phase)&&c.challenge&&c.group==='dungeon')message='Needs 2 players or falls back to Standard'+(c.hard?' on Hard.':'.')
    if(lock)message=`Level ${c.level} needed. You’re level ${s.level}.`
    else if(used)message='Attempt used. Next attempt Monday at 00:00 UTC.'
    else if(clash)message=`Already booked · ${list[s.booking.id].name}`
    else if(p.retry)message='Couldn’t confirm this change. Try again.'
    const warn=lock||used||clash||p.retry||warning(c,p.phase)
    const label=lock?'Locked':used?'Attempt used':clash?'View booking':p.retry?'Try again':c.id==='deep'?editingDeep?'Update delve':'Plan The Deep':c.id==='aerie'?'Choose party':c.id==='raid'?'Choose solo':tabIndex===1?'Save this change':'Use activity'
    const choose=()=>clash?manage():c.id==='raid'?soloRaid():c.id==='aerie'?party(c):useChoice()
    const actions=[button('prepare','Preparation',()=>preparation(c)),c.id==='aerie'?button('quest','Save Prince Tavin',quest):'',
      (!lock&&!clash&&c.id==='raid'||c.group==='dungeon'&&!lock&&atNext()&&p.phase===1&&!s.booking)?button('party-now','Choose party',()=>party(c),'outline'):'',
      button('apply',label,choose,'primary',!!(lock||used||readOnly()))]
    return {body,dock:`<div class="choice-bar"><p class="${warn?'danger':''}" role="status">${message}</p><div class="line">${actions.join('')}</div></div>`}
  }


  function returnPlan(i,note,focus){
    s.picker=null;tabIndex=i;s.note=note
    paint(true);if(focus)focusOn('#'+focus,true)
  }
  function useChoice(){
    const {choice,phase}=s.picker
    if(s.fail){
      s.fail=false;s.picker.retry=true;paint();return
    }
    if(choice.id==='deep'){
      book({...choice,solo:true},'The Deep is planned for 4:20 AM.')
      return
    }
    if(tabIndex===1){
      s.once[storeKey(s.date,phase)]={...choice}
      s.note='Change saved for this slot only.'
    }else{
      const day=tabIndex===0?s.plan:s.draft[s.day]
      day[phase]={...choice}
      s.note=tabIndex===0?'Save the schedule to apply your edits.':'Save the rotation to apply your edits.'
    }
    leavePicker()
  }
  function clearOnce(i){
    delete s.once[storeKey(s.date,i)]
    returnPlan(1,'Back on '+baseFor(s.date).name+'.','slot-'+i)
  }
  function saveSchedule(){
    const changes=phases.flatMap((name,i)=>same(s.plan[i],s.saved[i])?[]:[`${name} · ${titleFor(s.plan[i])} from ${phaseTime(i)}`])
    const warningText=s.plan.some(c=>c.id==='training')?'<p>Only two Training activities run each game day. A third becomes Rest.</p>':''
    ask('Save schedule?',`<p>Save all three slots together. Your running activity continues.</p>
      ${join(changes,v=>`<strong>${v}</strong>`)}${warningText}`,'Save schedule',()=>{
        s.saved=structuredClone(s.plan)
        returnPlan(0,'Saved. '+changes.join(' · '))
      })
  }
  function switchPlan(to){
    const label=to?'Use rotation':'Use Regular schedule'
    ask(label+'?',`<p>Start ${to?'rotation day 1':'the Regular schedule'} at 7:00 AM, the next game morning. Today’s slots and one-time changes stay as planned.</p>`,label,()=>{
      s.next=to;returnPlan(tabIndex,'Switch scheduled for 7:00 AM.')
    })
  }
  function saveRotation(){
    const first=!s.rotation
    s.rotation=s.draft;s.draft=null
    if(first)s.next=true
    returnPlan(2,'Rotation saved.'+(first||s.active?' Starts next game morning.':''))
  }
  function preparation(c){
    const help={
      training:`Gain a point below the level cap of ${getCap()}. Training at the cap still spends stamina and counts toward the daily limit.`,
      rest:'At the end of the slot, refill to your maximum. Rest uses no stamina.',
      arena:'Wednesday and Saturday at 18:40 UTC, opt in before the cutoff. With at least two entrants in your league, a tournament replaces Arena and costs 0 stamina. Otherwise you need 25 base stamina.',
      raid:'Start in the afternoon and finish at 7:00 AM. Bring tier 25 gear. Two starts a week across Solo and Party, with one chest for a clear.',
      aerie:'Bring tier 27 gear and Frost. Veyr’s breath hits the whole party. Watch for a wing sweep at half Health and strike when its guard opens. Enter and win the boss fight for your weekly chest.',
      deep:'Save Health for the last fight. Normal and Hard share one weekly attempt. On Hard the boss grows stronger, especially below half Health.'
    }
    const dungeonTip={
      'troll-hall':'Bring medium or heavy armor.','siltgate-cistern':'The Sluicekeeper can hit everyone.',
      'ashvault-foundry':'At half Health the Bellows Heart starts hitting everyone.','skychain-bastion':'After a sweep, the Chain Marshal targets the weakest fighter.'
    }
    const text=help[c.id]||(c.group==='trip'?'Health carries between fights. Bring Health potions and gear that helps you survive the last fight.':
      (c.challenge?'Decide who protects the party and who deals damage. A lone player falls back to Standard. ':'Bring a build that can survive the boss. ')+(dungeonTip[c.id]||''))
    const hard=c.group==='dungeon'&&c.hard?`<p>${c.hardHint} ${s.level>c.through?'Better gear requires full rewards.':'Your first Hard dungeon boss win of the week can improve gear rarity with full rewards.'}</p>`:''
    modal('Preparation',`<h3>${c.name}</h3><p>${text}</p>${hard}
      ${special(c)?'<p>Weekly reset on Monday at 00:00 UTC.</p>':''}
      ${c.group!=='camp'?'<p>You drink a Health potion below 40% Health. You have no Health potions available.</p>':''}
      ${c.group==='dungeon'&&!(s.level>c.through&&c.level<12)?'<p>Room gear chance · '+((c.level<12?3:6)*(s.level>c.through ? .5 : 1))+'% per room you enter and win. Boss loot requires a boss win.</p>':''}
      <p>Costs use base stamina. Check your load before departure.</p>
      <div class="line">${!solo(c)?link('role',0,'Change role'):''}${link('gladiator',8,'Battle plan')}${link('gladiator',2,'Potions')}${c.id==='arena'?link('tournaments',0,'Tournaments'):''}</div>
      <div class="line">${act('Back',closeModal)}</div>`)
  }
  function quest(){
    modal('Save Prince Tavin',`<small>Optional quest · Level 27</small><p>A signal lamp still burns above Skychain Bastion.</p>
      <p>Read the watchkeeper’s note, clear Skychain Bastion, then defeat Veyr with a party. Meet Tavin at camp to finish the rescue.</p>
      <p>Reward · Aerie rescuer and Tavin’s signal lantern for your home.</p>
      <div class="line">${link('home',0,'Open Home')}${act('Back to the Aerie',closeModal)}</div>`)
  }
  function book(choice,message){
    s.booking=choice;s.date=0
    returnPlan(1,message,'manage-1')
  }
  function soloRaid(){
    ask('Solo raid',`<h3>Ironwake Redoubt</h3><p>Next afternoon · 4:20–7:00 AM · 60 base stamina once</p>
    <p>You fight alone. This replaces your afternoon and evening for one day. The weekly chest is shared with party runs.</p>`,'Plan solo raid',()=>{
      book(pick('raid',{solo:true}),'Solo raid planned for 4:20 AM.')
    })
  }
  const tripTime=c=>`Next afternoon · ${c.id==='raid'?'4:20–7:00 AM':'4:20 AM'} · ${c.cost} base stamina`
  const partyHeader=c=>`<small>${tripTime(c)}</small><h3>${titleFor(c)}</h3>
    <p>${c.id==='raid'?'Replaces your afternoon and evening.':'For one afternoon only.'} Your Regular schedule stays the same.</p>`
  const friends=()=>[[s.long?'Varro of the Black Mountains':'Varro',30],['Galen',30],['Cassia',25]]
  const invitation=()=>pick('aerie',{challenge:true})
  function inviteDetail(){
    const c=cardFor(invitation())
    modal('Dungeon invite',`${partyHeader(c)}<p>Junia invited you. Accept to join her party of two. A hired fighter fills the third seat.</p>
      ${s.booking?'<p class="danger">Leave your other booking first.</p>':''}
      <div class="line">${act('Back',closeModal)}${act('Decline',()=>{s.invited=false;paint();toast('Invitation declined.')})}
      ${button('accept','Accept',()=>{
        s.invited=false;s.roster=[{name:'Junia',level:30,leader:true}]
        book({...invitation(),joined:true},'Invitation accepted. Your party runs at 4:20 AM.')
      },'primary',!!s.booking||levelLocked(c)||readOnly())}</div>`)
  }
  function party(c,selected=[],adding=false){
    const staged=partySite(c)&&!adding
    const seats=2-(adding?s.roster.length:0)
    const rows=friends().filter(([name])=>!adding||!s.roster.some(f=>f.name===name))
    const add=name=>{
      if(staged)return party(c,selected.includes(name)?selected.filter(n=>n!==name):[...selected,name])
      startParty([name])
    }
    function startParty(names){
      const recruits=friends().filter(([name])=>names.includes(name)).map(([name,level])=>({name,level}))
      if(adding)s.roster.push(...recruits)
      else{
        s.roster=recruits
        book(pick(c.id,{hard:!!c.hard,challenge:!!c.challenge}),'Party planned. Check who has accepted before departure.')
      }
      manage()
    }
    modal('Choose party',`${partyHeader(c)}
      ${staged?'<p>At least two players must enter. A hired fighter fills the third seat for a pair.</p>':'<p>Everyone must accept the same difficulty.</p>'}
      ${!adding&&s.invited&&c.id==='aerie'&&s.level>=30?`<div class="row"><div class="grow"><small>Join a party</small><p>Junia · Party challenge</p></div>${act('Dungeon invite',inviteDetail,'outline')}</div>`:''}
      <small>${adding?'Invite players':'Start a party'}</small>
      ${join(rows,([name,level],i)=>`<div class="row"><div class="grow"><strong>${name}</strong><p>Level ${level}</p></div>
      ${level<c.level?`<span class="muted">Level ${c.level} needed</span>`:button('friend-'+i,staged?selected.includes(name)?'Added ✓':'Add':'Invite',()=>add(name),selected.includes(name)?'accent':'',!selected.includes(name)&&selected.length>=seats,`aria-label="${staged?'Add':'Invite'} ${name}"`)}</div>`)}
      ${staged?`<p>${selected.length?'Aster + '+selected.join(' + '):'Add at least one friend, then confirm the trip.'}</p>`:''}
      <div class="line invite-actions">${link('role',0,'Change role')}${act('Back',adding?manage:closeModal)}
      ${staged?button('confirm-trip','Confirm trip',()=>startParty(selected),'primary',!selected.length):''}</div>`)
  }
  function cancelTrip(){
    const c=s.booking
    const label=c.joined?'Leave party':c.id==='deep'?'Cancel delve':c.solo?'Cancel raid':partySite(c)?'Cancel trip':'Cancel party'
    ask(label+'?',`<p>Release ${list[c.id].name} and return to your day plan?</p>`,label,()=>{
      s.booking=null;s.roster=[];returnPlan(1,'Booking removed. Your day plan applies.','slot-1')
    },'danger')
  }
  function manage(){
    const c=cardFor(s.booking)
    if(c.solo){
      modal(c.name,`${partyHeader(c)}<p>${c.id==='deep'?'One attempt shared across depths and difficulties.':'Solo · Uses stamina once.'}</p>
        <div class="line">${act('Preparation',()=>preparation(c))}
        ${c.id==='deep'?act('Edit depth',()=>{tabIndex=0;changePhase(1,true,'deep')}):''}
        ${act(c.id==='deep'?'Cancel delve':'Cancel raid',cancelTrip,'danger')}${act('Back',closeModal)}</div>`)
      return
    }
    modal(c.id==='raid'?'Raid party':'Dungeon party',`${partyHeader(c)}
      <div class="row"><strong class="grow">Aster · Level ${s.level}</strong><span class="good">${c.joined?'Accepted':'Leader'}</span></div>
      ${join(s.roster,(f,i)=>`<div class="row"><div class="grow"><strong>${f.name} · Level ${f.level}</strong><p>${f.leader?'Leader':'Invite sent'}</p></div>
        ${f.leader?'':act('Cancel invite',()=>{s.roster.splice(i,1);manage()})}</div>`)}
      ${s.roster.length<2?'<p>Open seat</p>':''}
      ${partySite(c)&&!c.joined?'<p class="gold">If nobody accepts by 4:20 AM, you rest for free.</p>':''}
      <p>Roles lock at departure. Entry depends on level and stamina.</p>
      <div class="line">${!c.joined&&s.roster.length<2?act('Invite players',()=>party(c,[],true),'outline'):''}
      ${link('role',0,'Change role')}${act(c.joined?'Leave party':partySite(c)?'Cancel trip':'Cancel party',cancelTrip,'danger')}${act('Back',closeModal)}</div>`)
  }


  function viewSlot(i){
    const today=tabIndex===1,rotation=tabIndex===2,d=today?s.date:0
    const replacement=today&&s.once[storeKey(d,i)]
    const started=today&&!i&&!d,reserved=today&&booked(d,i)
    const c=cardFor(reserved?s.booking:slotRow(i))
    const description=reserved?`Booked · Replaces ${titleFor(entry(d,i))}`:replacement?`One-time change · Replaces ${titleFor(baseFor(d).rows[i])}`:today?baseFor(d).name:''
    const when=rotation?'':today?time(i,d):phaseTime(i)
    const warn=started||reserved?'':warning(c,i)
    const cost=c.id==='rest'?'Recover stamina':c.id==='raid'&&i===2?'Continues from afternoon':`${c.cost} base stamina`
    const forecast=!rotation&&!started&&!d&&!s.booking&&!s.active&&!s.low&&!warn&&!s.once[1]&&slotRow(0).id==='rest'&&i>0
    const after=forecast?104-(i===2&&c.id!=='rest'?list[slotRow(1).id].cost:0)-c.cost:null
    const choices=[]
    if(reserved)choices.push(button('manage-'+i,c.solo?'View booking':'View party',manage))
    else if(!started&&(!rotation||s.draft)&&!readOnly()){
      choices.push(button('slot-'+i,today&&!replacement?'Change once':'Edit',()=>changePhase(i),'outline',false,
        `aria-label="${today&&!replacement?'Change once':'Edit'} ${phases[i]}"`))
      if(replacement)choices.push(button('clear-'+i,'Clear change',()=>clearOnce(i)))
      if(c.group==='dungeon'&&atNext()&&!s.booking)choices.push(button('friends-now','Choose party',()=>party(c)))
    }
    return `<article class="schedule-row card">
      <div class="little-scene">${art(c)}</div>
      <div class="summary"><small>${icon(phases[i].toLowerCase(),18)} ${phases[i]}${when?' · '+when:''}${started?' · Running now':''}</small>
        <h3>${titleFor(c)}</h3>
        ${description?`<p class="${replacement||reserved?'gold':''}">${description}</p>`:''}
        <p>${cost}${c.group==='trip'?` · Up to ${num(c.pay[0])} XP`:''}${started?' · This slot has started.':''}${after!==null?' · '+after+' after':''}</p>
        ${warn?`<p class="danger">${warn}</p>`:''}
      </div><div class="line">${c.group!=='camp'?act('Preparation',()=>preparation(c)):''}${choices.join('')}</div>
    </article>`
  }
  function bookingLinks(){
    if(s.booking)return `<div class="between card"><span>Booked · ${titleFor(s.booking)} · 4:20 AM</span>${act('View booking',manage)}</div>`
    if(s.level<15)return ''
    return `<div class="line"><strong>Book next afternoon</strong>
      ${join(['deep','aerie','raid'],id=>button('book-'+id,(id==='raid'?'Raids':list[id].name)+(levelLocked(list[id])?' · Level '+list[id].level+' needed':''),()=>changePhase(1,true,id,'book-'+id),'',levelLocked(list[id])))}</div>`
  }
  function partyLinks(){
    const c=cardFor(entry(0,1))
    return `<div class="card stack"><small>Next afternoon · 4:20 AM</small>
      ${s.booking?`<h3>${titleFor(s.booking)}</h3><div>${act(s.booking.solo?'View booking':'View party',manage,'primary')}</div>`:
      `<h3>Choose party</h3><p>Open a dungeon, the Cinder Aerie or Ironwake Redoubt and choose a party for this afternoon. The Regular schedule stays the same.</p>
      <div class="line">${c.group==='dungeon'?act('Choose party · '+c.name,()=>party(c),'primary'):''}${act('Browse activities',()=>{tabIndex=0;changePhase(1)},'outline')}${link('friends',0,'Find a friend')}${link('role',0,'Change role')}</div>`}
      ${s.invited&&s.level>=30?`<div class="between row"><div class="grow"><strong>Junia invited you to The Cinder Aerie</strong><p>Party challenge · 4:20 AM</p></div>${act('Dungeon invite',inviteDetail)}</div>`:''}
    </div>`
  }
  function scheduleView(){
    const regular=tabIndex===0,days=tabIndex===1,rotation=tabIndex===2
    const locked=s.level<5&&(days||rotation)
    const strip=pageHead(tabs[tabIndex],sectionTurn(tabs,tabIndex))+sectionTabs(['Regular','Day plans','Rotation','Parties','Requirements'],tabIndex,tabs)
    const head=`<div class="between"><small>In use · ${currentPlan()}</small><span class="muted">Morning ends at 4:20 AM</span></div>`
    const begin=editing=>{s.draft=editing?structuredClone(s.rotation):Array.from({length:3},()=>structuredClone(s.saved));s.day=0;s.note='';paint(true)}
    if(locked)return {strip,body:head+notice('Level 5 needed for Day plans and Rotation.')+act('Regular schedule',()=>turn(0))}
    if(tabIndex===3)return {strip,body:partyLinks()}
    if(tabIndex===4)return {strip,body:`<div class="stack card"><h3>Before departure</h3>
        <p>Arena runs in the evening. Dungeons run in the afternoon. Two Training activities can run each game day. A third becomes Rest.</p>
        <p>Stamina costs depend on your load. If you’re short at departure and automatic potions can’t cover it, you’ll rest instead.</p>
        <p>Win a dungeon or depth on Normal to unlock Hard there. Dungeon parties use up to three seats. For The Cinder Aerie and party raids, at least two players must enter.</p>
        <div class="line">${link('role',0,'Change role')}${link('gladiator',8,'Battle plan')}${link('gladiator',2,'Potions')}${link('home')}${link('tournaments')}</div></div>`}
    if(rotation&&readOnly())return {strip,body:head+notice('Read-only preview · No rotation saved.')}
    if(rotation&&!s.draft&&!s.rotation)return {strip,body:head+`<div class="card stack"><h3>No rotation yet</h3><p>Plan three game days. After Day 3, Day 1 starts again.</p><div>${act('Create rotation',()=>begin(false),'primary')}</div></div>`}
    const choose=(labels,key)=>`<div class="line date-buttons">${join(labels,(label,i)=>segment(key+i,label,s[key]===i,()=>{s[key]=i;s.note='';paint(true)}))}</div>`
    const pending=s.next!=null?`<div class="between"><p class="gold">${s.next?'Rotation day 1':'Regular schedule'} starts at 7:00 AM.</p>
      ${act('Keep '+(s.active?'rotation':'Regular schedule'),()=>{s.next=null;s.note='Switch cancelled.';paint()})}</div>`:''
    const intro=days?choose(dayLabels,'date'):rotation?choose(['Day 1','Day 2','Day 3'],'day'):
      '<p>Each edit starts with the next occurrence of that slot. Today’s morning is already running.</p>'
    const actions=[]
    if(regular){
      const clean=same(s.plan,s.saved)
      actions.push(button('save','Save schedule',saveSchedule,'primary',clean||readOnly()||s.conflict),
        button('undo','Undo changes',()=>{s.plan=structuredClone(s.saved);s.note='';paint()},'',clean||readOnly()))
      if(s.active&&s.next==null)actions.push(act('Use Regular schedule',()=>switchPlan(false)))
    }else if(rotation){
      if(s.draft)actions.push(button('save-rotation','Save rotation',saveRotation,'primary'),act('Cancel',()=>{s.draft=null;s.day=0;paint(true)}))
      else{
        actions.push(act('Edit rotation',()=>begin(true)))
        if(!s.active&&s.next==null)actions.push(act('Use rotation',()=>switchPlan(true),'primary'))
      }
    }else actions.push(link('tournaments',0,'See tournament times'))
    let body=head+(s.note?notice(s.note,'good'):'')+(readOnly()?notice('Read-only preview · Editing unavailable.'):'')+pending+intro
    if(s.conflict)body+=`<div class="between row"><p class="danger">Your schedule changed. Review the latest plan before saving.</p>${act('Reload latest',()=>{s.plan=structuredClone(s.saved);s.conflict=false;s.note='Latest plan loaded.';paint(true)})}</div>`
    body+=join([0,1,2],i=>viewSlot(i))
    if(atNext()&&!readOnly())body+=bookingLinks()+(s.invited&&s.level===30?`<div>${act('Dungeon invite · Junia',inviteDetail)}</div>`:'')
    if(regular&&s.plan.some(c=>c.id==='training'))body+=notice('Only two Training activities run each game day. A third becomes Rest.','gold')
    return {strip,body,dock:`<div class="line">${actions.join('')}</div>`,canBack:!regular}
  }


  function closeLayer(){
    if(s.picker){
      if(s.picker.big)tiles()
      else leavePicker()
      return true
    }
    if(tabIndex>0){turn(0);return true}
    return false
  }
  const status={
    normal:'Player',plan:'Regular schedule',today:'Day plans',party:'Needs a party',locked:'Locked',low:'Low stamina',third:'Third Training',
    once:'One-time change',deep:'The Deep',raid:'Raid',evening:'Arena',hard:'Hard challenge',newcomer:'Level 3',
    rotation:'Rotation',weekly:'Attempt used',failed:'Save error',conflict:'Conflict',empty:'No rotation',confirm:'Confirm save'
  }
  const close=by('book').querySelector('header .square')
  const funds=()=>`<div class="player"><span>Level ${s.level}</span><span>${icon('stamina',21)} ${s.low?12:variant==='third'?84:104} / 104</span></div>`
  function render(){
    const pickMode=s.picker&&!['loading','error'].includes(variant)
    by('panel').classList.toggle('picking',!!pickMode)
    const simple=body=>({body,funds:funds()})
    if(variant==='loading')return simple(loadingCard('activities'))
    if(variant==='error')return simple(errorCard('activities',()=>state('normal')))
    if(!pickMode)return {...scheduleView(),funds:funds()}
    return {title:'Choose an activity',funds:phaseBar()+funds(),strip:toolbar(),canBack:true,...(s.picker.big?fullCard():grid())}
  }
  function setup(){
    const picker=by('panel').classList.contains('picking')
    close.setAttribute('aria-label',picker?'Back to schedule':'Close')
    close.onclick=()=>current==='schedule'&&picker?leavePicker():closeBook()
    if(picker){
      $('#identity small').textContent='Schedule · '+source()
      if(innerWidth<=700&&s.picker.big)$('#identity h1').textContent=phases[s.picker.phase]+' activity'
      if(innerWidth<=700)$('.phone-phases').append($('.phase-bar'))
      if(by('filter'))by('filter').onchange=e=>filterBy(e.target.value)
      if(by('challenge')?.type==='checkbox')by('challenge').onchange=e=>updateMode({challenge:e.target.checked})
    }
    drawSchedule()
  }
  document.addEventListener('keydown',e=>{
    if(e.defaultPrevented||current!=='schedule'||by('book').hidden||!by('mirror').hidden||$('dialog[open]')||!s.picker?.big||!by('place'))return
    if(['ArrowLeft','ArrowRight'].includes(e.key)&&e.target.tagName!=='SELECT'){
      e.preventDefault();step(e.key==='ArrowLeft'?-1:1)
    }
  })
  let touch
  by('content').addEventListener('touchstart',e=>{
    touch=e.touches.length===1&&e.target.closest('#place')&&!e.target.closest('button,input,label,summary')?e.touches[0]:null
  },{passive:true})
  by('content').addEventListener('touchend',e=>{
    if(!touch||!s.picker?.big)return
    const x=e.changedTouches[0].clientX-touch.clientX,y=e.changedTouches[0].clientY-touch.clientY
    if(Math.abs(x)>45&&Math.abs(x)>Math.abs(y)*1.45)step(x<0?1:-1)
    touch=null
  },{passive:true})
  const media=matchMedia('(max-width:700px)')
  media.addEventListener('change',()=>{if(current==='schedule'&&!$('dialog[open]'))paint()})
  runStudy({
    ids:['schedule'],name:'Schedule',reset,render,cases:status,painted:setup,
    afterState:value=>{if(value==='confirm'&&!s.picker)saveSchedule()},
    phone:()=>{
      return {snapshot:JSON.stringify({tab:tabIndex,data:s})}
    },
    back:closeLayer,turn:i=>{s.picker=null;tabIndex=i;s.note=''},
    leave:()=>{close.setAttribute('aria-label','Close');by('panel').classList.remove('picking')},
    enter:()=>{s.picker=null},
    captures:Object.fromEntries(['change','edit','plans','rotation','dungeon','hard','challenge','party','invited','preparation','saved'].map((k,i)=>['old/schedule-'+k,['Activity list','Regular schedule','Day plans','Rotation','Dungeon','Hard','Party challenge','Choose party','Invite','Preparation','Saved'][i]])),
    before:()=> 'old/schedule-change'
  })
})()
