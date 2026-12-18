// HomeScene placements and HOME_TROPHY_TEXT, using the room atlas from the camp study.
;(()=>{
const prizes={
 wanderer:['Wayfarer’s pack','Win 10 expeditions.','Won 10 expeditions.'],
 bloodied:['Arena pennant','Win an Arena evening.','Won an Arena evening.'],
 'den-breaker':['Den breaker’s fang','Beat the Alpha of the Den.','Defeated the Alpha of the Den.'],
 'warlords-end':['Warlord’s standard','Beat the Raider Warlord.','Defeated the Raider Warlord.'],
 kingslayer:['Troll King’s crown','Beat the Troll King.','Defeated the Troll King.'],
 finalist:['Finalist’s shield','Reach a tournament final.','Reached a tournament final.'],
 victor:['Victor’s cup','Win a tournament.','Won a tournament.'],
 'aerie-rescuer':['Tavin’s signal lantern','Save Prince Tavin.','Saved Prince Tavin.']
}
const ids=Object.keys(prizes)
const tiers=['Home plot','Lodge','Trophy room','Great hall']
const iconOf=(id,width=48)=>sprite('homes',homeArt.trophies[id],width)
const nameOf=id=>prizes[id]?.[0]||'Empty'
const guest=()=>s.visit
const locked=()=>guest()||variant==='readonly'
const placed=id=>s.spots.indexOf(id)
const onShow=()=>s.spots.filter(Boolean)
const tabs=pages.home.tabs
const viewer=document.createElement('dialog')
viewer.id='trophy-view';viewer.setAttribute('aria-labelledby','prize-name')
document.body.appendChild(viewer)
let s,opener,album,shown
function reset(v,params){
 tabIndex=0
 s={tier:2,gold:240,earned:['wanderer','bloodied','finalist'],spots:['wanderer','bloodied',null,null],
   visit:false,choice:null,enabled:false,invited:false,disabledVisit:false,style:'classic',side:'Inside',
   expired:false,failed:v==='conflict'}
 if(v==='overflow'||v==='award'){s.tier=3;s.gold=90;s.earned=ids.slice();s.spots=['victor','aerie-rescuer','kingslayer','finalist','den-breaker','warlords-end']}
 if(v==='empty')s.spots.fill(null)
 if(v==='invitation')tabIndex=4
 if(['visitor','expired','guestempty','guesterror'].includes(v)){
   s.visit=true;s.expired=v==='expired';s.visitError=v==='guesterror'
   s.hostSpots=[v==='guestempty'?null:'wanderer',null,null,null,null,null]
 }
 if(params?.has('tab')&&!guest())tabIndex=Math.min(4,+params.get('tab')||0)
}
function turnTo(i){
 s.side='Inside';s.choice=null;s.moving=null;tabIndex=i;paint(true)
}
function layer(id,x,y,w,h){
 const {anchorPx:a,frame:f}=atlasFrames.homes[id]
 return `<div class="room-slice" style="left:${(x-a.x)/w*100}%;top:${(y-a.y)/h*100}%;width:${f.w/w*100}%">${sprite('homes',id,'100%')}</div>`
}
function room(){
 const tier=guest()?3:s.tier,spots=guest()?s.hostSpots:s.spots
 const interior=guest()||s.side==='Inside'||tabIndex===1
 const side=interior?'inside':'outside',skin=homeArt.skins[side]
 const {width:w,height:h}=skin,room=homeArt.tiers[tier]
 const mix=guest()?'classic':s.style
 let art=skin.order.map(k=>{const piece=homeArt.skins.styles[mix].tiers[tier][side][k];return layer(piece.frame,piece.x,piece.y,w,h)}).join('')
 if(interior)for(const spot of [...room.spots].sort((a,b)=>a.standY-b.standY)){
   const {standX:x,standY:y}=spot,id=spots[spot.spot-1]
   art+=layer(room.stand,x,y,w,h)
   if(id)art+=layer(homeArt.trophies[id],x,y-15,w,h)
 }
 const pins=interior?room.spots.map(({standX:x,standY:y,spot})=>{
   const id=spots[spot-1]
   if(!id&&(locked()||tabIndex!==1))return ''
   return button('pin-'+spot,`<span>${spot}</span>`,()=>id?inspect(id,'room'):pickSpot(spot-1),
    'spot-hit'+(id?'':' vacant'),false,`style="left:${100*x/w}%;top:${100*(y-(id?24:10))/h}%" aria-label="Spot ${spot} · ${nameOf(id)}" title="${nameOf(id)}"`)
 }).join(''):''
 return `<div class="stack house-column">
   <div class="home-drawing ${side}" style="aspect-ratio:${w}/${h}">${art}${pins}</div>
   <div class="between"><strong>${tiers[tier]} · ${spots.filter(Boolean).length} of ${spots.length} trophy spots</strong>
    ${guest()?'':`<span class="gold">${s.gold} gold</span>`}</div>
    ${guest()||tabIndex===1?'':`<div class="line segments">${['Outside','Inside'].map(x=>button('view-'+x,x,()=>{s.side=x;paint()},'',false,`aria-pressed="${s.side===x}"`)).join('')}</div>`}
  </div>`
}
function inspect(id,source='room'){
 if(s.expired||s.visitError)return
 album=guest()?s.hostSpots.filter(Boolean):source==='collection'?s.earned:onShow()
 if(!album.includes(id))return
 opener=document.activeElement
 shown=album.indexOf(id)
 showPrize()
 viewer.showModal()
 focusOn('#close-prize')
}
function dismiss(){
 viewer.close();opener?.focus({preventScroll:true})
}
function showPrize(){
 const id=album[shown],name=nameOf(id),spot=(guest()?s.hostSpots:s.spots).indexOf(id)
 const recorded=!guest()&&['wanderer','bloodied','finalist'].includes(id)
 const pos=spot<0?'In storage':`${tiers[guest()?3:s.tier]} · Spot ${spot+1}`
 const actions=locked()?'':`<div class="line">
  ${button('move-prize',spot<0?'Place trophy':'Move trophy',()=>{dismiss();s.moving=id;s.choice=null;tabIndex=1;paint(true);focusOn('#spot-0',true)},'gold')}
  ${spot>=0?button('store-prize','Put away',()=>{dismiss();store(spot)},''):''}</div>`
 const active=document.activeElement.id
 viewer.innerHTML=`<header><div class="brand">${icon('tournament',32)}<h2>${guest()?'Galen’s home':'Your trophies'}</h2></div>
  ${button('close-prize','×',dismiss,'square',false,'aria-label="Close trophy"')}</header>
  <div class="trophy-body" aria-live="polite">
    <div class="showcase"><i class="trim"></i><i class="trim"></i><i class="trim"></i><i class="trim"></i>
     ${iconOf(id,'var(--zoom)')}</div>
    <div class="prize-copy stack">
     <small>${pos}</small><h2 id="prize-name">${name}</h2>
     <div class="award-copy"><p>${guest()?'Galen':'Aster'} · ${prizes[id][2]}</p>
     ${id==='victor'&&!guest()?'<p class="record">Earned <time datetime="2026-10-09T23:20:00Z">9 Oct 2026 · 23:20 UTC</time></p>':recorded?'<p class="record">Recorded from your history · <time datetime="2026-10-10">10 Oct 2026</time></p><p>Original win date unavailable.</p>':'<p class="record">Win date unavailable.</p>'}</div>
     ${actions}
    </div>
  </div>
  <div class="prize-nav">${album.length>1?`${button('prev-prize','‹ Previous',()=>step(-1),'',shown===0)}
   <strong>${shown+1} / ${album.length}</strong>${button('next-prize','Next ›',()=>step(1),'',shown===album.length-1)}`:''}
    ${button('done-prize','Back to '+(tabIndex===1?'trophies':'room'),dismiss,'primary')}</div>`
 viewer.scrollTop=0
 if(viewer.open){
  const next=by(active)
  if(next&&!next.disabled)next.focus({preventScroll:true})
  else focusOn(shown===0?'#next-prize':'#prev-prize')
 }
}
function step(dir){
 if(shown+dir<0||shown+dir>=album.length)return
 shown+=dir;showPrize()
}
viewer.addEventListener('cancel',e=>{e.preventDefault();dismiss()})
viewer.addEventListener('keydown',e=>{
 if(['ArrowRight','ArrowLeft'].includes(e.key)){e.preventDefault();step(e.key==='ArrowRight'?1:-1)}
})
function prizeRow(id,slot,collection=false){
 const earned=guest()||s.earned.includes(id)
 const where=slot>=0?'Spot '+(slot+1):earned?'In storage':'Still to earn'
 const item=`${iconOf(id,48)}<div class="grow"><strong>${nameOf(id)}</strong><p>${where}${!earned?' · '+prizes[id][1]:''}</p></div>`
 if(!earned)return `<div class="row unearned">${item}</div>`
 return button('show-'+id,item+'<span class="gold open-arrow">›</span>',()=>inspect(id,collection?'collection':'room'),'row prize-row')
}
function applyEdit(fn){
 if(locked())return
 if(s.failed){
  s.failed=false
  modal('Your home changed',`<p>Check the trophy spots and try again.</p>${act('Reload room',()=>turnTo(1),'primary')}`)
  return
 }
 fn();s.choice=null;s.moving=null;paint();focusOn('#panel')
}
function store(i){
 if(locked())return
 const name=nameOf(s.spots[i])
 modal('Put away '+name+'?',`<p>Spot ${i+1} will be empty. You keep the trophy in your collection.</p>
    <div class="line">${act('Cancel',closeModal)}${button('confirm-store','Put away',()=>applyEdit(()=>{s.spots[i]=null;toast('Trophy put away.')}),'primary')}</div>`)
}
function place(id,to){
 const from=placed(id),other=s.spots[to]
 if(to===from||locked())return
 const action=from<0?'Place trophy':other?'Swap trophies':'Move trophy'
 const consequence=other?(from<0?nameOf(other)+' goes back into storage.':nameOf(other)+' moves to spot '+(from+1)+'.'):''
 modal(action+'?',`<div class="row">${iconOf(id)}<h3>${nameOf(id)}</h3></div>
   <p>${from>=0?'From spot '+(from+1):'From storage'} to spot ${to+1}. ${consequence}</p>
   <div class="line">${act('Cancel',closeModal)}${button('confirm-placement',action,()=>applyEdit(()=>{
    if(from>=0)s.spots[from]=other
    s.spots[to]=id;toast(nameOf(id)+' · Spot '+(to+1))
   }),'primary')}</div>`)
}
function pickSpot(i){
 if(s.moving)return place(s.moving,i)
 s.choice=i;paint()
 focusOn('#spot-'+i)
}
function collection(){
 const i=s.choice
 return `<div class="stack">
  ${locked()?'<p>Read-only · You can inspect your collection.</p>':`<div class="card stack">
    <div class="between"><h3>${s.moving?'Move '+nameOf(s.moving):'Trophy spots'}</h3>
      ${s.moving||i!==null?act('Cancel',()=>turnTo(1)):''}</div>
    <p>${s.moving?'Choose a destination.':i===null?'Choose a spot to change its trophy.':`Spot ${i+1} · ${nameOf(s.spots[i])}`}</p>
    <div class="spot-options">${s.spots.map((id,j)=>button('spot-'+j,'Spot '+(j+1),()=>pickSpot(j),'',!!s.moving&&s.moving===id,`aria-pressed="${i===j}" title="${nameOf(id)}"`)).join('')}</div>
    ${i!==null&&s.spots[i]?act('Put away',()=>store(i)):''}
  </div>`}
  ${s.moving?'':`<h3>${i!==null?'Choose a trophy':'Collection'}</h3>${ids.map(id=>{
   if(i===null||!s.earned.includes(id))return prizeRow(id,placed(id),true)
   return button('place-'+id,iconOf(id)+`<div class="grow"><b>${nameOf(id)}</b><p>${placed(id)<0?'In storage':'Spot '+(placed(id)+1)}</p></div>`,()=>place(id,i),'row prize-row',placed(id)===i)
  }).join('')}`}
 </div>`
}
function roomList(){
 const spots=guest()?s.hostSpots:s.spots
 return `<div class="stack">
  <div class="between"><h3>${guest()?'On display':'Your trophies'}</h3>${guest()?'':button('manage','Manage ›',()=>turnTo(1),'gold')}</div>
  ${spots.filter(Boolean).length?`<p>Choose a trophy in the room or below to see it up close.</p>${spots.map((id,i)=>id?prizeRow(id,i):'').join('')}`:
    `<article class="card stack"><h3>No trophies on display yet.</h3>${locked()?'':button('display','Put trophies on display',()=>turnTo(1),'primary')}</article>`}
  ${guest()?'<p>You’re visiting · Ends 20 Dec, 17:00 UTC</p>':locked()?'<p>Read-only · Viewing your home.</p>':`<div class="between"><p>${s.enabled?'Invited friends can visit.':'Your home is private.'}</p>
   ${s.tier===2?button('upgrade','Preview upgrade',upgrade):''}</div>`}
 </div>`
}
function upgrade(){
 modal('Preview Great hall',roomPreview()+`<p>6 trophy spots · 150 gold. Your trophies stay where they are.</p>
 <div class="line">${act('Cancel',closeModal)}${act('Upgrade',()=>{s.gold-=150;s.tier=3;s.spots.push(null,null);paint();toast('Home upgraded.')},'primary')}</div>`)
}
function roomPreview(){
 return `<div class="home-drawing" style="aspect-ratio:352/192">${layer('room/3',0,0,352,192)}</div>`
}
function invitation(){
 return {body:`<article class="card stack"><h3>${s.disabledVisit?'Invitation declined.':'Galen invited you to visit their home.'}</h3>
  ${s.disabledVisit?act('Back to camp',closeBook):`<p>Ends 20 Dec, 17:00 UTC</p>
    <div class="line">${act('Decline',()=>{s.disabledVisit=true;paint()})}${act('Visit home',()=>state('visitor'),'primary')}</div>`}</article>`}
}
function guests(){
 return `<div class="card stack"><h3>${s.enabled?'Invitations are on.':'Your home is private.'}</h3>
  <p>Only friends you invite can visit. Each invitation lasts 48 hours.</p>
  ${s.enabled?button('invite',s.invited?'End invitation':'Invite Galen',()=>{
    modal(s.invited?'End invitation?':'Invite Galen to visit?',`<p>${s.invited?'Galen will lose access to your home.':'Galen can visit your home for 48 hours.'}</p>
      <div class="line">${act('Cancel',closeModal)}${act(s.invited?'End invitation':'Invite',()=>{s.invited=!s.invited;paint()},'primary')}</div>`)
  },'primary',locked()):''}
  ${button('access',s.enabled?'Close home to guests':'Allow invitations',()=>{
    if(!s.enabled){s.enabled=true;paint();return}
    modal('Close home to guests?',`<p>All open invitations will end.</p><div class="line">${act('Cancel',closeModal)}
     ${act('Close home to guests',()=>{s.enabled=s.invited=false;paint()},'primary')}</div>`)
  },'',locked())}</div>`
}
function decorate(){
 return `<article class="card stack"><h3>Room preview</h3><p>View the same trophies with different house styles.</p>
   ${Object.entries(homeArt.skins.styles).map(([id,data])=>button('skin-'+id,data.name,()=>{s.style=id;paint()},'',locked(),`aria-pressed="${id===s.style}"`)).join('')}
  </article>`
}
function render(){
 const header=guest()?pageHead('You’re visiting',button('leave','Leave home',()=>state('invitation'),'gold')):
   pageHead(tabs[tabIndex],sectionTurn(tabs,tabIndex))+sectionTabs(tabs,tabIndex)
 const base={title:guest()?'Galen’s home':'Home',strip:header,funds:guest()?'Visiting':icon('money',24)+' '+s.gold+' gold'}
 if(s.expired)return {...base,strip:pageHead('Visit ended'),body:`<article class="card stack"><h3>This visit is no longer available.</h3>${act('Back to camp',closeBook,'primary')}</article>`}
 if(s.visitError)return {...base,body:errorCard('this home',()=>state('visitor'))}
 if(variant==='loading')return {...base,body:loadingCard('home')}
 if(variant==='error')return {...base,body:errorCard('your home',()=>state('normal'))}
 if(!guest()&&tabIndex===4)return {...base,...invitation()}
 const side=guest()||tabIndex===0?roomList():tabIndex===1?collection():tabIndex===2?guests():decorate()
 return {...base,body:`<div class="room-layout">${room()}${side}</div>`}
}
runStudy({
 name:'Home',ids:['home'],render,reset,
 cases:{normal:'Owner',visitor:'Visitor',invitation:'Invitation',guestempty:'Empty visit',guesterror:'Visit error',expired:'Expired',conflict:'Conflict',closeup:'Close-up',award:'Dated award'},
 captures:{owner:'Owner room',placement:'Trophy spots',visitor:'Galen’s home'},
 source:'18 Dec · Fixture + local home sample',
 before:()=>guest()||tabIndex===4?'visitor':tabIndex===1?'placement':'owner',
 turn:i=>{s.choice=null;s.moving=null;s.side='Inside';tabIndex=i},
 afterState:v=>{if(v==='confirm')store(0);if(v==='closeup'||v==='award'){focusOn('#pin-1');inspect(s.spots[0])}},
 back:()=>{if(guest()){state('invitation');return true}if(tabIndex){turnTo(0);return true}return false},
 close:()=>{if(guest()){s.visit=false;s.expired=false;s.visitError=false;tabIndex=4}}
})
})()
