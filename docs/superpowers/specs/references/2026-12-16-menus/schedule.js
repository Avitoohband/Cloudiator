;(()=>{
  const phases=['Morning','Afternoon','Evening'], times=['3:00 AM','4:20 AM','5:40 AM']
  const trips=['Woodland Path','Ruined Outpost','Mountain Pass','Slatewater Ford','Cinderstep Pass','Stormglass Ridge','Sunbreak Summit']
  const caves=['Wolf Den','Raider Stronghold','Troll Hall','Siltgate Cistern','Ashvault Foundry','Skychain Bastion']
  const base=['Rest',trips[0],'Rest']
  const row=(label,action)=>`<div class="between"><strong>${label}</strong>${action}</div>`
  const card=body=>`<article class="card stack">${body}</article>`
  const help='Arena runs in the evening only. Dungeons run in the afternoon only. Only two Training activities can run per game day. A third becomes Rest.'
  const prep=`<p>Plan who will protect the party and who will deal damage. Bring Health potions for the boss.</p><p>You drink a Health potion below 40% Health. You have no Health potions available.</p>`
  pages.schedule={title:'Schedule',tabs:['Regular schedule','Day plans','Rotation','Parties','Requirements'],render(i,s){
    s.plan??=base.slice();s.saved??=base.slice();s.date??=0;s.day??=0;s.once??={}
    const upd=(patch,message)=>{Object.assign(s,patch);paint();if(message)toast(message)}
    const ask=(label,copy,fn)=>modal(label,`<p>${copy}</p><div class="line">${act('Cancel',closeModal)}${act(label,fn,'primary write')}</div>`)
    const group=(field,names)=>`<div class="line">${names.map((n,k)=>act(n,()=>upd({[field]:k}),s[field]===k?'primary':'')).join('')}</div>`
    const regular=!s.active, inUse=regular?'Regular schedule':'Rotation'
    const day=s.draft||s.rotation, date=s.date, slot=n=>date*3+n
    function pick(n,choice){
      const names=['Training','Rest',...n===2?['Arena']:[],...trips,...n===1?caves:[]]
      const old=choice.split(' · ')[0], single=i===1,rotation=i===2
      let name=old,hard=choice.includes('Hard'),party=choice.includes('Party challenge')
      function draw(){
        const dungeon=caves.includes(name)
        const options=names.map(v=>{
          const t=trips.indexOf(v),d=caves.indexOf(v),level=[1,5,10,15,20,25,30][t]||[3,7,12,17,22,27][d]
          const label=v+(level?' · Level '+level:'')
          return level>25?`<button disabled>${label} needed</button>`:act(label,()=>{if(name!==v)hard=party=false;name=v;draw()},name===v?'primary':'')
        }).join('')
        const save=()=>{
          const value=name+(hard?' · Hard':'')+(party?' · Party challenge':'')
          if(single)s.once[slot(n)]=value
          else if(rotation)s.draft[s.day][n]=value
          else s.plan[n]=value
          upd({},single?'Day plan updated.':'')
        }
        modal(single?'Change this slot':phases[n]+' activity',`<h3>${name}</h3>${dungeon?`<small>Difficulty</small>
          <div class="line">${['Normal','Hard'].map((v,k)=>act(v,()=>{hard=!!k;draw()},hard===!!k?'primary':'')).join('')}</div>
          ${hard&&name==='Siltgate Cistern'?'<p>The Sluicekeeper sweeps more often. Better gear requires full dungeon rewards.</p>':''}
          ${act((party?'✓ ':'')+'Party challenge',()=>{party=!party;draw()},party?'accent':'')}
          ${party?'<p>Needs 2 players. A lone player falls back to Standard.</p>':''}`:''}
          ${details('Preparation',dungeon?prep:help)}
          ${act(single?'Save this change':'Use activity',save,'primary write')}
          ${single&&s.once[slot(n)]?act('Clear change',()=>{delete s.once[slot(n)];paint()}):''}
          <div class="line">${options}</div>${act('Cancel',closeModal)}`)
      }
      draw()
    }
    const party=()=>go('schedule',3)
    if(i===3){
      const current=s.once[slot(1)]||s.plan[1],where=caves.includes(current.split(' · ')[0])?current:'Siltgate Cistern · Hard · Party challenge'
      return card(`<small>Next afternoon · 4:20 AM</small><h3>${where}</h3><p>${where.startsWith('Siltgate')?'Level 17 · 40 base stamina. ':''}All players must accept this difficulty.</p>
        ${s.party?`<h3>Dungeon party</h3>${row('Aster','Leader')}${row('Varro','Pending')}${row('Open seat',link('friends',0,'Invite players'))}<p>Your party enters when the afternoon starts. Entry depends on level and stamina.</p>${act('Cancel party',()=>ask('Cancel party','Release the reserved seats?',()=>upd({party:false})),'danger write')}`:
        `<h3>Choose party</h3><p>For this run only. Your Regular schedule stays the same.</p>${s.state==='empty'?link('friends',0,'Find a friend'):row('Varro · Level 25',act('Invite Varro',()=>upd({party:true},'Invitation sent in this preview.'),'primary write'))}`}
        ${link('role',0,'Change role')}${link('schedule',1,'Back to Schedule')}`)
    }
    if(i===4)return card(`<h3>Before departure</h3><p>${help}</p>${prep}${link('role')}${link('gladiator',8,'Battle plan')}${link('gladiator',2,'Potions')}${link('home')}${link('tournaments')}`)
    if(i===2&&!day)return card(`<h3>No rotation yet</h3><p>Plan 3 game days. When Day 3 ends, Day 1 starts again.</p>${group('day',['Day 1','Day 2','Day 3'])}${act('Create rotation',()=>upd({draft:[0,1,2].map(()=>s.saved.slice())}),'primary')}`)
    const rows=i===2?day[s.day]:i===1?(s.active?s.rotation[date%3]:s.saved):s.plan
    let stamina=104
    const slots=rows.map((v,n)=>{
      const change=i===1&&s.once[slot(n)],name=change||v,started=i===1&&!date&&!n
      const t=trips.indexOf(name),d=caves.includes(name.split(' · ')[0])
      const cost=t>=0?30:name==='Training'?20:name==='Arena'?25:name==='Rest'?0:null
      stamina=cost===null||stamina===null?null:cost?stamina-cost:104
      return card(`${row(icon(phases[n].toLowerCase())+' '+phases[n],'<small>'+(!n&&(!i||started)?'Running now · ':'')+(!i&&!n?'7:00 AM':times[n])+'</small>')}
      ${row(name,started?'<p>This slot has started.</p>':act(i===1&&!change?'Change once':'Edit',()=>pick(n,name)))}
      <p>${i===1?(change?'One-time change':inUse)+' · ':''}${cost===0?'Recover stamina':cost?cost+' stamina':'Check entry requirements'}${t>=0?' · Up to '+[30,75,150,300,500,750,0][t]+' XP':''}${stamina!==null?' · '+stamina+' after':''}</p>
      ${d?act('Choose party',party):''}${(d||t>=0)?details('Preparation',prep+link('role')):''}
      ${i===1&&n===1?more(act('The Deep',()=>modal('The Deep','<h3>The Cinder Aerie</h3><p>Level 30 needed</p>'))+'<button disabled>Raids · Level 27 needed</button>'):''}`)
    }).join('')
    const switchPlan=()=>{const label=regular?'Use rotation':'Use Regular schedule';return act(label,()=>ask(label,'Your current activity continues.',()=>upd({active:regular})))}
    const save=()=>upd({saved:s.plan.slice()},'Regular schedule saved in this preview.')
    const end=i===1?link('tournaments',0,'See tournament times'):i===2?s.draft?
      act('Save rotation',()=>upd({rotation:s.draft,draft:null}),'primary write')+act('Cancel',()=>upd({draft:null})):
      act('Edit rotation',()=>upd({draft:s.rotation.map(a=>a.slice())}))+switchPlan():
      act('Save schedule',()=>ask('Save schedule','Save all three parts together? Your current activity continues.',save),'primary write')+act('Undo changes',()=>upd({plan:s.saved.slice()}))+(!regular?switchPlan():'')
    return `<div class="between"><small>In use · ${inUse}</small><span class="good">${icon('stamina',20)} 104 / 104</span></div>
    ${i===1?group('date',['Today','Next game day','In 2 game days','In 3 game days']):i===2?group('day',['Day 1','Day 2','Day 3']):'<p>Edits apply to the next occurrence that has not started.</p>'}
    ${slots}${s.state==='confirm'?'<p class="gold">Your current activity continues. Apply these changes?</p>':''}<div class="line">${end}</div>${details('Details',help)}`
  }}
})()

