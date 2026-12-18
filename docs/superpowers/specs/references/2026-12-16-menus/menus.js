// Local interactions for the camp design review. No account or game writes.
;(()=>{
const join=(a,f)=>a.map(f).join('')
const card=h=>`<article class="card stack">${h}</article>`
const row=(pic,head,sub='',action='')=>`<div class="row">${pic?icon(pic,32):''}<div class="grow"><strong>${head}</strong>${sub?`<p>${sub}</p>`:''}</div>${action}</div>`
const bar=(key,val)=>`<div class="between"><span>${key}</span><strong>${val}</strong></div>`
const meter=(label,value,w)=>bar(label,value)+`<div class="meter"><i style="width:${w}%"></i></div>`
const push=(s,changes,msg)=>{Object.assign(s,changes);paint();if(msg)toast(msg)}
const ask=(name,copy,yes)=>modal(name,`<p>${copy}</p><div class="line">${act('Cancel',closeModal)}${act(name,yes,'write primary')}</div>`)
const group=(arr,sel,fn)=>`<div class="line segments">${join(arr,(n,j)=>act(n,()=>fn(n,j),sel===j?'accent':''))}</div>`
const choose=(label,opts,j=0,id='')=>`<label class="between">${label}<select ${id?'id="'+id+'"':''}>${join(opts,(n,i)=>`<option ${i===j?'selected':''}>${n}</option>`)}</select></label>`
const empty=t=>card(`<h3>${t}</h3>${act('Refresh',()=>state('normal'))}`)
const profile=(name,txt='View profile')=>act(txt,()=>{window.actor=name;go('profile')})
const watch=(n,label='▶ Watch')=>act(label,()=>playSample(n),'primary')
const sample=subject=>modal(subject,`<p>This review includes three playable Arena examples. The game opens this event’s own replay here.</p>${watch(1,'Watch sample bout')}${act('Back',closeModal)}`)
function list(data,s,key,fn){
 if(!data.length)return empty('No matches')
 const step=prefs.lists==='pages'?6:data.length
 const last=Math.ceil(data.length/step)-1,n=Math.min(last,s[key]||0)
 const move=d=>{s[key]=n+d;paint(true)}
 return (last?`<div class="between">${n?act('‹ Back',()=>move(-1)):'<button disabled>‹ Back</button>'}${n+1} / ${last+1}${n<last?act('Next ›',()=>move(1)):'<button disabled>Next ›</button>'}</div>`:'')+join(data.slice(n*step,(n+1)*step),fn)
}
const body=layers=>`<span class="paperdoll">${join(layers,k=>sprite('gladiators',k+'/idle/se/0','100%').replace('sprite',k.startsWith('hair')?'sprite hair-tint':k.startsWith('cloth')?'sprite cloth-tint':'sprite'))}</span>`
window.portrait=name=>body(name==='Aster'?['body-female','cloth-female','hair-ponytail','weapon-spear']:['body','cloth','armor-light','hair',name==='Cassia'?'weapon-axe':'weapon-sword','offhand-shield'])
const slots=['Weapon','Off hand','Head','Body','Feet'], parts=['spear','shield','helmet','armor-light','boots-heavy']
const gear=[['Spear','Sword','Axe','Bow'],['Round shield'],['Iron helmet','Leather hood'],['Light armor','Heavy armor'],['Light boots','Heavy boots']]
const attrs=['Strength','Agility','Vitality','Endurance','Precision']
const health=['Never drink one','Below 25% health','Below 40% health','Below 60% health']
const stamina=()=>meter('Stamina','104 / 104',100)
function identity(s){
 const preview=s.look||0
 return `<article class="identity"><div class="between"><h2>Aster</h2>${link('title',0,'Founder ›','plain')}</div>
 <div class="land">${sprite('closeups',preview?'fitting-hall':'fitting-camp','100%')}${preview?body(['body-female','cloth-female','skin-'+['','ashroad-ronin','threadstep-ninja','bellgrove-guardian'][preview]+'-female','hair-ponytail','weapon-spear']):portrait('Aster')}${!s.noPet?sprite('pets','pet-camp-dog/idle/se/0','45%'):''}</div>
 <div class="stack"><strong>Guardian · Level 1 · Bronze league</strong>${stamina()}${bar('Training','Practice yard')}</div></article>`
}
function practice(){
 const dummy=(mode=0)=>modal('Practice fight',group(['Balanced','Tank','Glass cannon','Custom'],mode,(_,j)=>dummy(j))+
 `<label>Level <input type="number" min="1" max="30" value="1"></label>`+choose('Stance',['Offensive','Balanced','Defensive'],[1,2,0,1][mode])+
 details('Attributes · 14 points',join(attrs,(n,j)=>bar(n,`<input type="number" min="0" max="14" value="${[[3,3,3,3,2],[2,1,6,4,1],[6,3,1,1,3],[3,3,3,3,2]][mode][j]}">`)))+
 details('Gear',join(slots,(n,j)=>choose(n,['None',...gear[j]]))+choose('Gear level',['Level 1']))+
 card('<small>Arena rules · You / Dummy · sample</small>'+bar('Health','213 / 217')+bar('Damage','15 / 10')+bar('Attack speed','1.22 s / 0.95 s')+bar('Armor blocks','16% / 12%')+bar('Critical','3% / 3%')+bar('Chance to hit','71% / 71%'))+
 '<p>Free practice. No stamina, schedule slot or rating.</p>'+act('Fight',()=>sample('Practice fight'),'primary')+act('Cancel',closeModal))
 dummy()
}
function slotPicker(s,j,name=s.worn[j]||gear[j][0]){
 const locked=/Iron|Heavy/.test(name),two=/Spear|Bow/.test(name)
 const now=s.worn[j]||'Empty'
 const wear=()=>{s.worn[j]=name;if(two)s.worn[1]='';if(j===1&&name&&/Spear|Bow/.test(s.worn[0]))s.worn[0]='';paint();toast('Preview queued for the next slot')}
 modal(slots[j],bar('Worn',now)+group([...gear[j],'Remove'],name?gear[j].indexOf(name):gear[j].length,n=>slotPicker(s,j,n==='Remove'?'':n))+
 card(`<h3>${name||'Empty'} ${name?'· L'+(locked?5:1):''}</h3>`+(j===0&&name?bar('Damage',({Spear:'9.1',Sword:'6',Axe:'8',Bow:'6'})[name])+bar('Hands',two?'2':'1')+bar('Attack interval',({Spear:'1.20',Sword:'1.00',Axe:'1.40',Bow:'1.10'})[name]+' s'):'')+bar('Change',now+' → '+(name||'Empty'))+ (two?'<p>Uses both hands. Your off hand will be empty.</p>':''))+
 (locked?'<button disabled>Needs level 5</button>':act(name?'Wear '+name:'Leave empty',()=>ask('Queue change',name||'Remove '+now,wear),'primary'))+link('inventory',0,'Open inventory'))
}
const gearRows=s=>join(slots,(name,j)=>row(parts[j],s.worn[j]||'Empty',name,act('Inspect ›',()=>slotPicker(s,j))))
function build(s){
 s.points??=attrs.map(()=>2)
 const earned=s.state==='overflow'?20:10;if(earned===10)s.points=attrs.map(()=>2);const free=earned-s.points.reduce((a,b)=>a+b,0)
 const change=(j,n)=>{s.points[j]+=Math.min(free,Math.max(0,n));paint()}
 return `<div class="grid">${card('<h3>Class and battle plan</h3>'+bar('Guardian','Vitality +5% · Endurance +5%')+group(['Offensive','Balanced','Defensive'],s.stance??1,(_,j)=>push(s,{stance:j}))+choose('Health potion',health,s.health??2,'threshold')+details('Equipment',gearRows(s))+bar('Load','6 / 24.7')+bar('Maximum stamina','104')+act('Queue build',()=>ask('Queue build','Your changes apply from the next slot. Points spent are permanent.',()=>toast('Build queued in this preview')),'primary write'))}
 ${card('<h3>Attribute points</h3>'+bar(earned+' earned',free+' left')+join(attrs,(n,j)=>bar(n,`<span class="line"><input aria-label="${n}" type="number" value="${s.points[j]}" min="2" max="${free+s.points[j]}" data-point="${j}">${free?[1,5].map(d=>act('+'+d,()=>change(j,d))).join(''):'<button disabled>+1</button><button disabled>+5</button>'}</span>`))+details('PvE build tip','Build Vitality and Endurance. A shield helps in long fights.')+'<button disabled>Respec · Coming later</button>')}</div>`
}
document.addEventListener('change',e=>{
 const a=e.target
 if(a.id==='threshold')states.gladiator.health=a.selectedIndex
 if(a.hasAttribute('data-point')){const v=states.gladiator.points,j=+a.dataset.point;v[j]=Math.max(2,Math.min((variant==='overflow'?20:10)-v.reduce((a,b)=>a+b)+v[j],Math.floor(+a.value)));paint()}
})

const bouts=[['Varro','Won','2:40 AM · +10 renown · Rating +13',1],['Cassia','Lost','1:20 AM · +2 renown · Rating −13',0],['Iron Warden','Won','NPC · 12:00 AM · +3 renown',2],['Bronze Sentinel','Lost','NPC · Fri 9 Oct · 10:40 PM',-1],['Severus','Won','Tie-break · 9:20 PM · Rating +15',-1],['Arena bout','Lost','Wed 30 Sep · Rating −9',-2],['Tournament bout','Lost','Sat 26 Sep · 9:40 PM',-2],['Tournament bout','Won','Wed 23 Sep · 9:40 PM',-2]]
function bout([n,r,sub,id]){
 return row(r==='Won'?'gold':'bronze',`<span class="${r==='Won'?'good':'danger'}">${r}</span> · ${n}`,sub+(id===-2?' · replay no longer kept':''),id===-2?act('Result',()=>modal(n,r+' · '+sub)):id===-1?act('▶ Watch',()=>n==='Bronze Sentinel'||n==='Severus'?playSample(n==='Severus'?1:0,'Arena',extraFights):sample(n)):watch(id))
}
function history(s){
 const types=['Arena 3–3','Tournament fights 2','Expeditions 5']
 const past=[bouts.slice(0,6),[['Bronze quarterfinal','Lost','26 Sep · 5th · +7 renown',-2],['Bronze final','Won','23 Sep · 1st · 100 gold · +60 renown',-2]],[['Woodland Path','Won','12:20 AM · +20 gold · Light boots',-1],['Mountain Pass','Lost','Fri 9 Oct · 11 PM',-1],['Mountain Pass','Won','Fri 9 Oct · 8:20 PM · +120 gold',-1],['Woodland Path','Won','1 Oct · +20 gold',-2],['Woodland Path','Won','30 Sep · +20 gold',-2]]]
 return group(types,s.kind||0,(_,kind)=>push(s,{kind}))+bar('Last 90 days · Replays kept 7 days',act(s.old?'Oldest first':'Newest first',()=>push(s,{old:!s.old})))+(s.state==='empty'?empty('No history yet'):list(s.old?past[s.kind||0].reverse():past[s.kind||0],s,'hist',bout))
}
pages.gladiator={title:'My gladiator',tabs:['Overview','Level and stamina','Potions','Attributes and stats','Worn equipment','History','Gear','Cosmetics','Plan a build'],render(i,s){
 s.worn??=['Spear','','','','']
 if(s.state==='visitor')return card('<h3>One fighter. Your choices.</h3><p>You’re watching as a visitor.</p>'+link('account',0,'Sign in with Google to create your gladiator','primary'))
 const potion=row('stamina','Stamina potion ×'+(s.state==='empty'?0:3),'+30 stamina · 0 of 2 drunk this game day','<button disabled>Drink · +30</button>')+'<p>Your stamina is full.</p>'
 if(i===5)return history(s)
 if(i===8&&s.state!=='confirm')return build(s)
 if(s.state==='confirm')return card('<h3>Queue build?</h3><p>Your changes apply from the next slot. Points spent are permanent.</p>'+act('Queue build',()=>{state('normal');toast('Preview queued')},'primary')+act('Cancel',()=>state('normal')))
 let side=''
 if(!i)side=row('guardian','Guardian bonuses','Vitality +5% · Endurance +5%')+
 card('<small>Suggested split · of every 10 points</small><div class="split">'+join(['Vitality','Strength','Endurance','Precision','Agility'],(n,j)=>`<span>${n}<b>${[5,2,2,1,0][j]}</b></span>`)+'</div>')+
 row('training','Training at the practice yard','In progress · ends 4:20 AM')+`<div class="line">${link('role',0,'PvE roles')}${link('friends')}${profile('Aster','My profile')}</div>`+link('gladiator',4,'Worn equipment　›','main-action')+more(link('gladiator',8,'Plan a build')+link('title')+link('schedule')+link('messages'))
 if(i===1)side=card(stamina()+potion)+card(meter('Level 1','0 / 100 XP',0)+'<p>Next expedition up to +30 XP · 70 more to Level 2</p>'+bar('Base points','10 / 140')+details('Details','Each level costs 100 × your level. Class and gear bonuses are added separately.'))+link('gladiator',2,'Potions ›','main-action')
 if(i===2)side=card(potion+act((s.auto?'✓ ':'')+'Drink one by itself before an activity',()=>push(s,{auto:!s.auto}),'write')+details('Details','Before a shortfall, drink instead of resting. These count toward the daily limit of 2.'))+card(row('hp','Health potion ×'+(s.state==='empty'?0:2),'At most one per fight')+choose('In a fight',health,s.health??2,'threshold')+link('gladiator',8,'Battle plan ›'))+link('inventory',1,'Shops · Potions ›','main-action')
 if(i===3)side=card('<small>Attributes · 10 points</small>'+join(attrs,(n,j)=>bar(n,[2,3].includes(j)?'2 +5%':'2'))+link('gladiator',8,'Plan a build ›','main-action'))+card('<small>Stats · with rare Spear</small>'+bar('Health','123 · Arena 213')+bar('Damage','13 · Arena 15')+bar('Attack speed','1.12 s · Arena 1.22 s')+bar('Armor','None · Arena 7.8')+bar('Aim','Arena +0.05%')+bar('Critical','3% · +57% damage')+act('Practice fight',practice,'primary'))
 if(i===4||i===6)side=bar('Load 6 / 24.7',link('gladiator',7,'Cosmetics ›'))+gearRows(s)+link('gladiator',8,'Plan a build ›','main-action')+more(link('inventory')+act('Practice fight',practice))
 if(i===7){
 const cat=s.cat||0,looks=['Normal look','Ashroad Ronin','Threadstep Ninja','Bellgrove Guardian']
 side=group(['All','Banners','Pets','Skins'],cat,(_,cat)=>push(s,{cat}))+
 ([0,1].includes(cat)?join(['Arena banner','Supporter Banner'],(n,j)=>row(j?'supporter-banner':'arena',n,s.banner===n?'Wearing':'Yours',act(s.banner===n?'Take off':'Wear',()=>push(s,{banner:s.banner===n?'':n})))):'')+
 ([0,2].includes(cat)?row('camp-dog','Camp dog',s.noPet?'Yours':'Wearing',act(s.noPet?'Wear':'Take off',()=>push(s,{noPet:!s.noPet}))):'')+
 ([0,3].includes(cat)?join(looks,(n,j)=>row('hood',n,j?'Preview only':'Wearing',act(s.look===j?'Selected':'Try on',()=>push(s,{look:j})))):'')+link('shop',1,'Open fitting room ›','main-action')+act('Open my Showoff card',()=>{window.actor='Aster';go('profile');by('content').querySelectorAll('button').forEach(b=>{if(b.textContent.includes('Showoff card'))b.click()})})
 }
 return `<div class="hero-grid">${identity(s)}<div class="stack">${side}</div></div>`
}}

const leagues=['Bronze','Silver','Gold','Platinum','Diamond','Champion']
const triple=[['Varro','Won','Bout 1 of 3 · +5 renown · Rating +6',1],['Cassia','Lost','Bout 2 of 3 · +1 renown · Rating −5',0],['Iron Warden','Won','Bout 3 of 3 · NPC · +2 renown',2]]
pages.arena={title:'Arena',tabs:['Standings','Arena bouts','Season prizes'],render(i,s){
 const visitor=s.state==='visitor',archive=!!s.archive,n=s.league||0
 const intro=`<div class="scene">${sprite('closeups','arena','100%')}<div><small>${archive?'Season 1 · Archived':'Season 2 · Current'}</small><h2>${archive?'Final standings':'Arena standings'}</h2><p>${archive?'Ended Sat 26 Sep':'Ends in 13 days 23 h · Sat 24 Oct'}</p></div></div>`
 if(i===2)return intro+card('<small>Gold by league</small>'+bar('League','1st / 2nd / 3rd')+join(leagues,(name,j)=>bar(icon(name.toLowerCase())+' '+name,['200 / 120 / 80','300 / 180 / 120','400 / 240 / 160','400 / 240 / 160','400 / 240 / 160','500 / 300 / 200'][j]))+details('Details','The top three earn 100, 60 or 40 renown and a badge. First place also earns Champion. Play at least 5 human bouts. Rewards pay once in your highest qualifying league.'))
 if(i===1)return (visitor?'':s.state==='empty'?empty('No recent bouts'):card(bar('Evening · 2 of 3 won','+8 renown · Rating +1')+join(triple,bout)+link('results',0,'All my bouts in Results ›','main-action')))+details('Sample Arena bouts',join(['NPC opponent','Varro','Cassia','NPC defeat','0 HP tie-break','Waiting for publication','Varro’s view'],(n,j)=>act(n,()=>j<3?playSample([2,1,0][j]):j<5?playSample(j-3,'Arena',extraFights):modal(n,j===5?'The bout is not published yet.':watch(1,'Watch example')))))+link('gladiators',0,'Find a gladiator')
 const league=leagues[n],rows=archive?(n?[]:rankings.archive):rankings[league.toLowerCase()]
 return `<div class="rank-layout"><div class="stack">${intro}${group(['Current','Archive'],+archive,(_,x)=>push(s,{archive:x,rank:0,league:0}))}
 ${visitor||archive?'':card('<small>Your standing · Bronze</small>'+bar('Rating','1015')+bar('Rank','#27')+bar('Combat strength','412')+meter('Human bouts','3 of 5',60)+'<p>Two more human bouts to qualify.</p>'+link('arena',1,'My bouts ›','main-action'))}
 ${details('How leagues work','Bronze below 25 · Silver 25–59 · Gold 60–79 · Platinum 80–99 · Diamond 100–107 · Champion 108+. Your level, points and best gear determine progression. NPC fights do not affect rating.'+link('info',0,'Read the Wiki'))}</div>
 <div class="stack">${group(leagues,n,(_,league)=>push(s,{league,rank:0}))}<small>${league} · Rating / Human W–L</small>${s.state==='empty'||!rows.length?empty('No standings in '+league+' yet'):list(rows,s,'rank',([pos,name,rating,wl,note])=>`<div class="row ${name==='Aster'?'accent':''}">${+pos<=3?icon(['gold','silver','bronze'][+pos-1]):'#'+pos}<div class="grow">${profile(name,name)}<p class="good">${note}</p></div><b>${rating}</b><span class="muted">${wl}</span></div>`)}</div></div>`
}}
pages.results={title:'Results',tabs:['My bouts','Everyone','Your rewards'],render(i,s){
 const filter=s.filter||0
 if(i===2)return card('<small>Recent dungeon rewards</small><p>From your 20 most recent activity notifications.</p><h3>No recent dungeon rewards.</h3>'+link('notifications',0,'Notifications ›'))
 const sampleList=details('Sample replays and expeditions',join(['Aster vs Varro','Iron Warden','Aster vs Cassia','Woodland Path','Ruined Outpost','Mountain Pass','Wolf Den','Raider Stronghold','Troll Hall'],(n,j)=>act(n,()=>j<3?playSample([1,2,0][j]):sample(n))))
 if(s.state==='empty')return empty('No results yet')
 if(i===1)return '<p>Replays stay for 7 days. Results and credited rewards stay for 90 days.</p>'+list(everyone,s,'publicPage',([n,sub,replay])=>row(sub.startsWith('Arena')?'arena':sub.split(' ')[0].toLowerCase(),n.replace(/You$/,' · You'),sub,replay?act('Replay',()=>sub.startsWith('Expedition')?sample(n):playSample(n.includes('lost')?0:1)):' '))+sampleList
 const keep=b=>!filter||b[1]===['','Won','Lost'][filter]
 return bar(group(['All','Won','Lost'],filter,(_,filter)=>push(s,{filter,r:0})),'● Unwatched · kept 7 days')+card('<small>Sat 10 Oct · 2:40 AM</small>'+bar('Arena evening · 2 of 3 won','+8 renown · Rating +1')+join(triple.filter(keep),bout))+list(bouts.filter(keep),s,'r',bout)+sampleList
}}
const tournaments=[
 ['7 Oct · Bronze','Before round 1','Entrants are ready. Results appear after each round.'],
 ['3 Oct · Bronze','Semifinals','5 entrants · 3 byes · You are not entered.'],
 ['30 Sep · Bronze','Final revealed','Placements pending.'],
 ['26 Sep · Bronze','Completed','5th place · You earned 7 renown.'],
 ['23 Sep · Bronze','Tie-break final','Both fell at 0 HP. A seeded tie-break decided it.'],
 ['19 Sep · Gold','No bracket','Only one qualifier. Regular Arena instead.'],
 ['16 Sep · Silver','Completed','Replay no longer kept.'],
 ['10 Oct · Bronze','Scheduled','The bracket appears at 9:40 PM GMT+3.']]
pages.tournaments={title:'Tournaments',tabs:['Registration','Brackets','Placements'],render(i,s){
 const visitor=s.state==='visitor'
 if(!i){
 const toggle=()=>push(s,{entry:!s.entry},'Preview saved for next tournament')
 return `<div class="grid">${card(`<div class="scene">${sprite('closeups','tournament','100%')}<div><small>Next tournament</small><h2>Sat 10 Oct</h2><p>9:40 PM GMT+3 · 6:40 PM UTC</p></div></div>`+bar('Starts in','17 h 59 min')+bar('Evening schedule','Rest')+bar('Stamina','104 · Entry costs 0')+link('schedule',0,'Edit evening schedule ›'))}
 ${card('<h3>Automatic entry</h3>'+bar('Automatically enter tournaments',s.entry?'On':'Off')+'<p>Choose Arena and opt in before the cutoff. A league needs two entrants. Without a bracket, regular Arena still costs 25 stamina.</p>'+act(s.entry?'Turn off':'Automatically enter tournaments',()=>ask('Save entry','Applies to the next tournament before the cutoff.',toggle),'primary write')+details('Details','Every Wednesday and Saturday at 6:40 PM UTC. Each bout starts at full health. Eliminated fighters stay to spectate. Bronze gold prizes 40 / 24 / 12, Silver 60 / 36 / 18, Gold 80 / 48 / 24, Champion 100 / 60 / 30.')+link('tournaments',1,'Browse brackets ›'))}</div>`
 }
 const k=s.match??(i===1?1:3),[date,status,copy]=tournaments[k]
 const names=k===4?['Aster','Severus']:k===6?['Lucilla','Marcellus','Nerva','Titus']:['Varro','Severus','Cassia','Decimus','Aster','Aurelia','Bellator','Corvina']
 const pos=[1,2,3,3,5,5,5,5]
 const intro=choose('Tournament',tournaments.map(a=>a[0]),k,'seasonBouts')+row('tournament',date+' · '+status,visitor&&k===3?'8 entrants':copy)
 if(s.state==='empty'||[5,7].includes(k))return intro+empty('No bracket to show')
 if(i===2)return intro+([3,4,6].includes(k)?join(names,(n,j)=>row(j<3?['gold','silver','bronze'][j]:'tournament',pos[j]+' · '+n,'',profile(n))):card('Placements pending.'))+link('tournaments',1,'Back to bracket')
 const entrants=k===0?['Aster','Bellator','Cassia','Corvina','Nerva','Severus','Titus','Varro']:k===2?['Bellator','Cassia','Corvina','Faustina','Gallus','Nerva','Titus','Varro']:k===1?['Aurelia','Cato','Decimus','Faustina','Gallus']:names
 const rounds=entrants.length===2?['Final']:entrants.length===4?['Semifinals','Final']:['Quarterfinals','Semifinals','Final']
 const turn=Math.min(s.round??(k===1?1:k===0?0:rounds.length-1),rounds.length-1)
 const pairs=brackets[k].filter(b=>b.round===turn+1)
 const fights=brackets[k].map(b=>b.play).filter(Boolean)
 return intro+details('Entrants ('+entrants.length+')',join(entrants,n=>profile(n,n)))+group(rounds,turn,(_,round)=>push(s,{round}))+
 join(pairs,({pair,winner,play},j)=>card('<small>Bout '+(j+1)+'</small>'+bar(pair.join(' vs ')||'Waiting for previous round',winner?(pair.length===1?'Bye':'Winner · '+winner):'Pending')+
 (play?act('Watch replay',()=>playSample(fights.indexOf(play),'Tournament',fights),'main-action'):k===6?'Replay no longer kept':'')))+act('Placements ›',()=>{s.match=k;go('tournaments',2)})
}}
document.addEventListener('change',e=>{if(e.target.id==='seasonBouts')push(states.tournaments,{match:e.target.selectedIndex,round:null})})

const offers=[
 ['Spear',10,'Rare','Varro',450,'Damage 18.2 · 1.20 s · 2 hands · Weight 6','4 min ago · 6 d 23 h left',78],
 ['Iron helmet',5,'Uncommon','Aster',95,'Armor 5.18 · Weight 4','25 min ago · 6 d 23 h left',34],
 ['Round shield',1,'Common','Cassia',18,'Armor 3 · Weight 5','2 h ago · 6 d 21 h left',7],
 ['Axe',5,'Common','Severus',90,'Damage 12 · 1.40 s · 1 hand · Weight 6','9 h ago · 6 d 14 h left',30],
 ['Heavy boots',10,'Uncommon','Lucilla',240,'Armor 4.6 · Weight 4','2 d ago · 4 d 23 h left',69],
 ['Light armor',1,'Rare','Varro',35,'Armor 2.6 · Weight 3','4 d ago · 2 d 23 h left',13],
 ['Bow',10,'Common','Cassia',1250,'Damage 12 · 1.10 s · 2 hands · Weight 3','6 d 22 h ago · 1 h 59 min left',60]]
const fee=p=>Math.max(1,Math.floor(p*.05))
const priceNote=p=>p>=2&&Number.isSafeInteger(p)?'You receive '+(p-fee(p))+' gold after a '+fee(p)+' gold fee.':'Choose a whole price of at least 2 gold.'
function offerForm(a,s){
 modal('List '+a.name,card(bar(tradeReview.itemPic(a.name),a.rarity+' · Level '+a.level)+tradeReview.stats(a))+
 '<label>Price in gold <input id="offerPrice" type="number" min="2" value="20"></label><p id="feeLine">'+priceNote(20)+'</p>'+
 act('List for sale',()=>{
 const p=+by('offerPrice').value
 if(!Number.isSafeInteger(p)||p<2){offerForm(a,s);return toast(priceNote(p))}
 ask('Confirm listing',a.name+' · '+p+' gold · 7 days. '+priceNote(p),()=>{
 s.mine.unshift([a.name,a.level,a.rarity,'Aster',p,'From your inventory','Just listed · 7 days left',a.sell])
 s.mine[0].source=a.index;s.sold.add(a.index);s.events.unshift('Listed '+a.name+' for '+p+' gold');go('market',2)
 })
 },'primary')+act('Cancel',closeModal))
}
pages.market={title:'Marketplace',tabs:['Browse','Sell','My listings','History'],render(i,s){
 const visitor=s.state==='visitor',blank=s.state==='empty'
 s.mine??=[offers[1]];s.sold??=new Set();s.events??=[]
 const heading=visitor?'<p>Sign in to trade.</p>':bar('Available gold · 100','Inventory 22 / 60')
 if(i===3)return card('<small>Proposed history · this preview</small>'+ (s.events.length?join(s.events,t=>row('market',t)):'<p>No recent trades. List an item or cancel a listing to see its history here.</p>')+link('market',2,'My listings ›'))
 const filters=group(['All','Weapons','Armor'],s.filter||0,(_,filter)=>push(s,{filter,page:0}))
 const refresh=act('Refresh',()=>push(s,{page:0},'Listings refreshed'))
 if(i===1){
 const sort=['Newest','Level','Name','Damage','Armor','Weight']
 const field=sort[s.order||0].toLowerCase()
 const items=tradeReview.bag.filter(a=>!a.bound&&!a.status&&a.kind!=='Potions'&&!s.sold.has(a.index)&&(!s.filter||a.kind===['','Weapons','Armor'][s.filter]))
 if(s.order)items.sort((a,b)=>field==='name'?a.name.localeCompare(b.name):(b[field]||0)-(a[field]||0))
 if(s.asc)items.reverse()
 return heading+bar(filters,choose('Sort',sort,s.order,'sellSort')+act(s.asc?'Reverse ↑':'Reverse ↓',()=>push(s,{asc:!s.asc})))+bar('Active listings · '+s.mine.length+' of 5',link('market',2,'Manage ›'))+(blank?empty('No free tradable items'):`<div class="grid">${join(items,a=>`<div class="row">${tradeReview.itemPic(a.name)}<div class="grow"><strong>${a.name} ${a.count>1?'×'+a.count:''}</strong><p>Level ${a.level} · ${a.rarity}</p></div>${s.mine.length===5?'<button disabled>Full</button>':act('List ›',()=>offerForm(a,s))}</div>`)}</div>`)+details('Details','Equipment must be free and tradable. No listing fee. A sale costs 5% rounded down, at least 1 gold. Listings expire after 7 days.')
 }
 if(s.state==='confirm')return card('<h3>Buy Round shield for 18 gold?</h3><p>Level 3 purchase example · 82 gold left</p>'+act('Confirm purchase',()=>{s.events.unshift('Bought Round shield · 18 gold');state('normal');toast('Sample purchase complete')},'primary')+act('Cancel',()=>state('normal')))
 const data=i===2?s.mine:[offers[0],...s.mine,...offers.slice(2)]
 const subset=data.filter(a=>i===2||!s.filter||(/Spear|Axe|Bow/.test(a[0])?1:2)===s.filter)
 if(s.sort&&i===0)subset.sort((a,b)=>a[s.sort===1?4:1]-b[s.sort===1?4:1])
 if(s.reverse&&i===0)subset.reverse()
 return heading+(i===0?bar(filters,`<div class="line">${choose('Sort',['Newest','Price','Level'],s.sort,'browseSort')}${act(s.reverse?'Reverse ↓':s.sort?'Lowest first':'Newest first',()=>push(s,{reverse:!s.reverse}))}</div>`):'')+
 bar(visibleCount(),refresh)+(blank||!subset.length?empty('No listings'):list(subset,s,'page',a=>{
 const [name,l,r,seller,p,desc,when,npc]=a,own=seller==='Aster'&&!visitor
 const cancel=()=>ask('Cancel listing','Return '+name+' to inventory?',()=>{s.mine=s.mine.filter(x=>x!==a);s.sold.delete(a.source);s.events.unshift('Cancelled '+name);push(s,{page:0},'Listing cancelled')})
 return card(`<div class="line">${tradeReview.itemPic(name)}<div class="grow"><h3>${name}</h3><p>Level ${l} · ${r} · Tradable</p></div><b class="${p>100&&!visitor?'danger':'gold'}">${p.toLocaleString('en-US')} gold</b></div>`+bar(desc,visitor?'':own?act('Cancel listing',cancel):'<button disabled>Buy for '+p+' gold</button>')+
 bar(own?priceNote(p):visitor?'Sold by '+seller:'Buying unlocks at level 3',profile(seller,seller+' ›'))+details('Details','Listed '+when+' · NPC value '+npc+' gold'))
 }))
 function visibleCount(){return (blank?0:subset.length)+(i===2?' of your 5 listings':' open listings')}
}}
const camera=(name,follow)=>{by('camp').style.transform='scale(1.3)';by('camp').style.transformOrigin='center';closeBook();toast((follow?'Following ':'Finding ')+name+' · camera preview')}
pages.gladiators={title:'Gladiators',tabs:['Everyone','New in camp','Friends & visits'],render(i,s){
 const visitor=s.state==='visitor'
 if(i===2)return visitor?card('Sign in to add friends or visit a home.'):card(row('gladiators','Friends','Requests, spars and blocked players',link('friends',0,'Open ›'))+row('home','Visit a friend','Check your invitations',link('home',4,'Visit ›'))+link('notifications',1,'Invitations'))
 const q=s.q||'',people=(i?rosterRows.slice(0,3):rosterRows).filter(([n])=>n.toLowerCase().includes(q.toLowerCase()))
 const tools=visitor?'':`<div class="line">${act('Find my gladiator',()=>camera('Aster',false))}${act('Follow my gladiator',()=>camera('Aster',true))}${link('friends')}</div>`
 return bar(`<input type="search" aria-label="Filter by name" placeholder="Filter by name" id="findPlayer" value="${escapeText(q)}">`,tools)+'<p>50 players · 43 in camp · 6 on expeditions · 1 resting at home</p>'+
 (s.state==='empty'?empty('No gladiators in camp'):list(people,s,'page',([name,sub])=>{
 const n=name.split(' ')[0]
 return row(sub.split(' ')[0].toLowerCase(),profile(n,name),sub,`<div class="line">${sub.includes('expedition')?act('Watch expedition',()=>sample(n+' · Expedition')):n==='Otho'?'<span class="muted">Resting at home</span>':act('Find',()=>camera(n,false))+act('Follow',()=>camera(n,true))}</div>`)
 }))
}}
document.addEventListener('input',e=>{
 const a=e.target
 if(a.id==='offerPrice')by('feeLine').textContent=priceNote(+a.value)
 if(a.id==='findPlayer'){const pos=a.selectionStart;push(states.gladiators,{q:a.value,page:0});by('findPlayer').focus();by('findPlayer').setSelectionRange(pos,pos)}
 if(a.dataset.volume){prefs[a.dataset.volume]=+a.value;a.nextElementSibling.textContent=a.value+'%'}
})
document.addEventListener('change',e=>{
 const a=e.target
 if(a.id==='browseSort')push(states.market,{sort:a.selectedIndex,page:0,reverse:false})
 if(a.id==='sellSort')push(states.market,{order:a.selectedIndex})
 if(a.dataset.volume)savePrefs()
})
pages.settings={title:'Settings',tabs:['Menu','Sound','Names and titles','Seasonal decorations','Help'],render(i,s){
 const set=(k,v)=>{prefs[k]=v;savePrefs()}
 const field=(k,title,options)=>card('<h3>'+title+'</h3>'+group(options,options.indexOf(prefs[k]),v=>set(k,v)))
 const toggle=(k,t)=>act((prefs[k]?'✓ ':'')+t,()=>set(k,!prefs[k]),prefs[k]?'accent':'')
 const sound=(key,title)=>card(bar(title,toggle(key+'Mute',prefs[key+'Mute']?'Unmute':'Mute'))+`<div class="line"><input aria-label="${title}" class="grow" data-volume="${key}" type="range" min="0" max="100" value="${prefs[key]}" ${prefs[key+'Mute']?'disabled':''}><b>${prefs[key]}%</b></div>`)
 const options=['Off','When zoomed in','Always']
 const out=[
 ()=>' <div class="grid">'+card(toggle('pinned','Keep the menu open')+'<p>When off, the rail slides away when you leave it.</p>')+field('place','Menu position',['left','bottom','right'])+field('lists','Lists',['scroll','pages'])+field('size','Menu size',['small','medium','large'])+field('width','Menu width',['standard','wide'])+'</div>',
 ()=>card(bar(prefs.sound?'Sound is on':'Sound is off',act(prefs.sound?'Turn sound off':'Turn sound on',()=>set('sound',!prefs.sound),'primary'))+'<p>Silent design preview</p>')+sound('music','Music')+sound('sfx','Sound effects'),
 ()=>field('names','Names',options)+'<p>Gladiator names from zoom 1.4, NPC names from zoom 2.</p>'+field('titles','Titles',options)+'<p>Titles appear beside names from zoom 2.</p>'+(s.state==='visitor'?'':link('title')),
 ()=>card(row('christmas-deer','Holiday decorations',s.state==='empty'?'No seasonal theme right now.':'Christmas · December 1–31 UTC')+toggle('decor','Show holiday decorations in camp')),
 ()=>card(row('settings','Game Info','Wiki and Future Updates',link('info',0,'Open ›'))+link('account',0,'Clock and account')+(s.state==='visitor'?'':row('results','Send feedback','Report a bug or share an idea.',link('messages',3,'Send…','primary'))))
 ][i]()
 return out+'<p>Saved in this browser for review. Changes apply at once.</p>'
}}
})()

