// Patch history from the approved review of tests/fixtures/patches.ts.
;(()=>{
const patches=[["1.4","Watch your expedition, class bonuses and a clock setting",["Watch your expedition: while your gladiator is away, a button at the bottom of the camp shows where it is and opens the live view.","My gladiator shows your class's bonuses and its suggested split of points.","Clock: choose a 12-hour or 24-hour clock in the menu under your name. Every time in the game follows it on this device.","Patch numbers: the menu under your name shows the patch you are playing, each patch note shows its number, and Patch history lists what every patch added."]],["1.3.1","Phone attribute points",["Each attribute has +1 and +5 buttons when you create a gladiator or plan a build, on their own line on a phone.","Tap a points number and type: what you type replaces it. A number above what you have left is corrected when you leave the box, and the game says why.","The build step has no minus: points in a build that has taken effect are permanent. A gray Respec button says it is coming later as a paid option."]],["1.3","Messages, gold, fixed builds and bigger beds",["Messages: a button beside your name, with a count, where patch notes and news from the game arrive.","Notifications: what your training, expeditions, Arena fights and tournaments earned, with XP, level-ups, gear and gold.","Change your gladiator's look from the look patch note, free and as often as you like for now.","Money is now called gold everywhere. Your amount is unchanged.","When you level up, the build shows how many points are left. Saved points and your class are fixed; your stance can still change.","The beds in the camp are bigger, so a gladiator fits on one. Punchy asked for it."]],["1.2.1","Clearer busy buttons",["While a build, market, inventory or shop button sends its command, it dims and keeps the keyboard focus, and pressing it again does nothing."]],["1.2","Choose your gladiator's look",["Choose a look when you create a gladiator: a male or female body; short, long, ponytail or bald hair; skin, hair and clothes colours; a Random look and a live preview.","Every gladiator is drawn in its own look in the camp, on expeditions and in replays. Gladiators made before keep the original look.","A build the server refuses says why and reloads your gear, and the schedule drops an old saved note when the day changes in the background."]],["1.1","Evening Arena, waiting monsters, clearer menus",["Arena runs in the evening part of the day only. Wednesday and Saturday tournaments start in the evening too, at 18:40 UTC.","Plan the whole day and save it once. The schedule says which part is running now.","Market sales pay a fee of at least 1 gold, and the lowest price is 2 gold.","Character creation says how many points are left and each attribute's cap.","My gladiator shows the gear you wear, and the inventory swaps it with Wear. A shield comes back when a one-handed weapon replaces a two-handed one.","On an expedition, each monster waits at its spot, named over its head, until its fight."]],["1.0","Public launch",["Sign in with Google and create one gladiator: a name, a class (Berserker, Guardian or Duelist) and starting attribute points.","A shared camp where every gladiator lives out its day, with a camera you can move, on a desktop or a phone. Visitors can watch without signing in.","A day of three 80-minute parts (morning, afternoon and evening) that repeats until you change it: Training, Expedition, Arena or Rest.","Stamina: each activity spends it, a Rest refills it, and a part you cannot afford becomes a Rest.","Training earns attribute points for your build: five attributes, a fighting stance and gear in five slots.","Expeditions to the Woodland Path, the Ruined Outpost and the Mountain Pass earn XP, levels, gold and gear. Watch a trip live and replay its fights.","Automatic Arena fights in strength leagues, with a rating, renown and a replay of every bout.","Tournaments on Wednesdays and Saturdays, and four-week seasons with prestige awards.","Shops, a player market at fixed prices, and an inventory.","Results, the Gladiators list and every gladiator's profile."]]]
const tabs=['Messages','Notifications']
const filters=[
  ['All','Admin','Patch notes','Receipts','Player messages','Invitations'],
  ['All','Training','Adventures','Arena','Titles','Social']
]
const earned=['Founder','Wanderer','Tiro','Bloodied','Finalist','Collector','Rare Find','Moneyed']
const counts=rows=>rows.filter(r=>r.fresh).length
const badge=n=>`<span aria-hidden="true" class="count ${n?'':'none'}">${n>9?'9+':n}</span>`
const access=(name,n)=>`${name}, ${n} new`
const actorNames=['Galen','Varro','Cassia','Severus']
const invitations=[
  ['Friend request','guardian','Galen sent you a friend request.','See request','Add Galen to your friends list.'],
  ['Party invite','expedition','Varro invited you to Troll Hall.','Dungeon invite','Next afternoon · 40 base stamina. Hard difficulty. All players must accept this difficulty. Your Regular schedule stays the same.'],
  ['Spar invite','arena','Cassia invited you to spar.','See invite','Friendly spar. No stamina, schedule slot, rewards or rating changes.'],
  ['Raid invite','battle-plan','Severus invited you to Ironwake Redoubt.','Raid invite','Next afternoon and evening · 160 min · 60 stamina. Requires level 27. Your Regular schedule stays the same.']
]
function examples(fixture) {
  // The fixture's two unread messages and its older, read patch.
  const admin={id:'admin',group:1,tag:'Admin',pic:'supporter-banner',title:'A note from the game master',fresh:true,
    preview:'Thanks for playing: tell us what you would like to see next.',body:'<p>Thanks for playing the preview.</p><p>Tell us what you would like to see next.</p>'}
  const look={id:'look',group:2,tag:'Patch notes',pic:'menu-gladiator',title:"New: choose your gladiator's look",patch:'1.2',fresh:true,
    preview:'Pick a body, hair and colours. Changing your look is free for now.',
    body:'<ul><li>Gladiators now have their own look.</li><li>New gladiators choose a look when they are created.</li></ul>'}
  const evening={id:'evening',group:2,tag:'Patch notes',pic:'evening',title:'Evening Arena and clearer menus',patch:'1.1',date:'9 Oct',
    preview:'Arena and tournaments move to the evening.',body:'<p>What changed</p><ul><li>Arena runs in the evening part of the day only.</li><li>Menus are easier to read.</li></ul>'}
  let mail=[admin,look,evening]
  let notes=[
    {id:'history',group:4,pic:'gold',title:'Titles from your history',fresh:true,preview:'Patch 1.7 counted everything you have done since you joined.'},
    {id:'arena',group:3,pic:'arena',title:'Arena victory',fresh:true,preview:'+30 renown · Rating +12'},
    {id:'trip',group:2,pic:'sword',title:'Expedition victory: Ruined Outpost',fresh:true,preview:'+120 gold · +250 XP · Rare Sword (tier 5) · +35 gold for items that did not fit'},
    {id:'training',group:1,pic:'training',title:'Training finished',preview:'+1 attribute point'},
    {id:'loss',group:2,pic:'expedition',title:'Expedition defeat: Woodland Path',preview:'No rewards'}
  ]
  if(fixture)return [mail,notes]
  const invites=invitations.map(([tag,pic,title,action,explanation],idx)=>({
    id:'invite'+idx,group:5,idx,tag,pic,title,action,explanation,fresh:true,
    preview:['','Next afternoon · Hard · 40 base stamina','Free · No rewards or rating changes','Next afternoon and evening · 60 stamina'][idx]
  }))
  const reply={id:'reply',group:1,pic:'menu-results',tag:'Team reply',title:'An answer to your feedback',preview:'Thanks for the idea. You can now open Patch history from a patch number.',fresh:true}
  const event={id:'event',group:1,pic:'winter-supporter',tag:'Admin',title:'Winter at camp',preview:'Win an expedition on 3 different game days during Winter at camp.'}
  const receipt={id:'receipt',group:3,tag:'Receipt',title:'Receipt: Supporter Banner',pic:'menu-shop',
    preview:'You paid $2.99 USD through PayPal on 10 Oct for the Supporter Banner. Order CL-12345678. PayPal also emails its own receipt. For help with a payment, use Send feedback in Messages.'}
  const player={id:'player',group:4,tag:'Player message',pic:'duelist',title:'Cassia · Practice in the yard',preview:'I’ll be at the practice yard after Training. Want to try another spar?',fresh:true}
  mail=[admin,invites[0],look,player,invites[1],invites[2],invites[3],receipt,reply,event,evening]
  // Social deep links share the invitation ID. Only Messages counts pending invites.
  notes.push(...invites.map(r=>({id:'link'+r.idx,group:5,pic:r.pic,title:r.title,invite:r})),
    {id:'home',group:5,pic:'menu-home',title:'Galen invited you to visit their home.',fresh:true},
    {id:'spar',group:5,pic:'arena',title:'Spar with Cassia',preview:'Replay ready'},
    {id:'wear',group:4,pic:'gold',title:'New title',wear:'Finalist'},
    {id:'watch',group:3,pic:'arena',title:'Arena evening: 2 of 3 won',preview:'Won bout 1 (+5, rating +6) · lost bout 2 (+1, rating −5) · won bout 3 (+2)',watch:'▶ Watch',wear:'Bloodied'},
    {id:'dungeon',group:2,pic:'expedition',title:'Dungeon finished: Troll Hall',preview:'+250 XP · Level up! Now level 4',watch:'▶ Watch the trip'},
    {id:'rest',group:1,pic:'rest',title:'Aster rested instead of Training',preview:'Daily Training limit reached.'},
    {id:'season',group:3,pic:'bronze',title:'Season end · Moved down',preview:'Silver → Bronze · Start next season in Bronze. Win rated Arena bouts to climb back.'})
  if(variant==='overflow'){
    player.title='Cassia · Getting ready for a long expedition to the Ruined Outpost after the tournament'
    player.preview+=' We can also compare the gear we picked up on the way back from the Mountain Pass.'
    for(let i=0;i<24;i++){
      mail.push({...player,id:'p'+i,title:actorNames[i%4]+' · '+['Meet at camp','Tomorrow’s party','Practice in the yard','On the road'][i%4],date:(9-Math.floor(i/3))+' Oct',fresh:i<14})
      notes.push({...notes[1+i%4],id:'n'+i,date:(9-Math.floor(i/3))+' Oct',fresh:i<12})
    }
    mail.push({...receipt,id:'refund',title:'Refund: Supporter Banner',preview:'The Supporter Banner was refunded. Order CL-12345678.',date:'1 Oct'},
      {...event,id:'end',title:'Winter at camp has ended.',date:'1 Oct'})
  }
  return [mail,notes]
}

let s
const readOnly=()=>['readonly','fixture'].includes(variant)
const groupRows=()=>s.rows[tabIndex].filter(r=>!s.filter||r.group===s.filter)
const isList=()=>s.view==='list'
function reset(value,params){
  tabIndex=params?+(params.get('tab')==='1'):tabIndex
  s={rows:examples(value==='fixture'),filter:0,view:'list',page:0,sizes:{},worn:'Founder',seen:!!tabIndex,
    left:5,feedback:[['Idea','Let me open older changes from the patch number.','Answered'],['Balance','The last bout felt much harder than the first two.','Read'],['Other','Thanks for the new menus.','Sent']]}
  if(value==='empty'){s.rows=[[],[]];s.feedback=[]}
  if(['invites','confirm','expired'].includes(value)){tabIndex=0;s.filter=5}
  if(value==='expired')s.rows[0].find(r=>r.idx===0).answer='Expired'
  if(value==='blank'){s.filter=tabIndex?5:4;s.rows[tabIndex]=s.rows[tabIndex].filter(r=>r.group!==s.filter)}
  if(value==='overflow'){prefs.lists='pages';s.feedback.push(...s.feedback,...s.feedback)}
  if(params&&params.has('filter'))s.filter=Math.min(5,Math.max(0,+params.get('filter')||0))
  s.fail=value==='failure'
  if(params?.get('lists')==='scroll')prefs.lists='scroll'
}
function selectGroup(n){
  s.filter=n;s.page=0;s.banner='';by('toast').hidden=true
  paint(true);focusOn('#group-'+n)
}
function selectTab(i){
  s.page=s.filter=0;s.banner='';s.view='list';by('toast').hidden=true
  tabIndex=i
  if(i && !readOnly())s.seen=true
}
function subpage(view,detail){
  if(isList()){s.origin=document.activeElement.id;s.offset=by('content').scrollTop;s.oldPage=s.page}
  Object.assign(s,{view,detail,page:0,banner:''})
  paint(true);focusOn('#inbox-back')
}
function returnList(){
  if(isList())return false
  s.view='list';s.page=s.oldPage
  paint(true)
  by('content').scrollTop=s.offset
  focusOn('#'+(s.origin||'panel'),true)
  return true
}
function openLetter(r){
  if(!readOnly())r.fresh=false
  subpage('letter',r)
}
const readButton=(r)=>button('mark-'+r.id,'✓',()=>mark([r]),'mark-one',readOnly()||!!s.busy,
  `title="Mark as read" aria-label="Mark ${escapeText(r.title)} as read"`)
async function mark(rows,all=false){
  if(s.busy||readOnly()||!rows.length)return
  const snap=s,t=tabIndex,failed=[]
  const items=t?[rows]:rows.map(r=>[r])
  s.busy=true;s.banner='';for(const b of document.querySelectorAll('.mark-one,#mark-all'))b.setAttribute('aria-busy','true')
  for(let i=0;i<items.length;i++){
    if(t===tabIndex&&by('mark-all'))by('mark-all').textContent=t?'Marking…':`Marking ${i+1} of ${items.length}…`
    await new Promise(resolve=>setTimeout(resolve,Math.max(40,Math.min(230,1300/items.length))))
    if(s!==snap)return
    const bad=s.fail
    s.fail=false
    for(const r of items[i]){r.fresh=bad;r.failed=bad;if(bad)failed.push(r)}
  }
  s.busy=false
  if(!failed.length&&t)s.seen=true
  if(t!==tabIndex||current!=='messages'||!isList()||$('dialog[open]'))return
  s.banner=failed.length?`<span class="danger">${t?'Could not mark notifications.':all?'Marked '+(rows.length-failed.length)+' of '+rows.length+'.':'Could not mark.'}</span>`:''
  s.retry=failed
  paint()
  if(failed.length)focusOn('#retry-mark',true)
  else{
    toast(t?'Notifications marked as read.':`Marked as read. ${counts(s.rows[0])} unread.`)
    focusOn(all?'#section-'+t:'.mark-one:enabled, #panel:not(:has(.mark-one:enabled))',true)
  }
}
function filterStrip(){
  const list=s.rows[tabIndex]
  const names=tabs.map((name,i)=>access(name,counts(s.rows[i])))
  const strip=sectionTabs(tabs.map((name,i)=>name+' '+badge(counts(s.rows[i]))),tabIndex,names)
  return strip+`<div class="filters" role="group" aria-label="Filter ${tabs[tabIndex]}">${filters[tabIndex].map((v,i)=>{
    const n=counts(i?list.filter(r=>r.group===i):list)
    return button('group-'+i,`<span class="filter-name">${v}</span> ${badge(n)}`,()=>selectGroup(i),'',false,
      `aria-pressed="${s.filter===i}" aria-label="${access(v,n)}"`)
  }).join('')}</div>`
}
function pageOf(rows,key,fit,show=true){
  if(prefs.lists==='scroll')return [rows,'']
  const size=s.sizes[key]||fit,n=Math.ceil(rows.length/size)
  if(rows.length<=fit){s.page=0;return [rows,'']}
  s.page=Math.min(n-1,s.page)
  const move=i=>{s.page=i;paint(true);focusOn('#page-'+i)}
  const choices=[fit,10,25,50].map(x=>`<option value="${x}" ${x===size?'selected':''}>${x===fit?'Fit ('+fit+')':x}</option>`).join('')
  const dots=Array.from({length:n},(_,i)=>Math.abs(i-s.page)>2?'':button('page-'+i,String(i+1),()=>move(i),'',false,
    `aria-label="Page ${i+1}" aria-pressed="${s.page===i}"`)).join('')
  return [rows.slice(size*s.page,size*(s.page+1)),`<nav class="paginator" aria-label="Pages">
    ${button('prev','‹ Back',()=>move(s.page-1),'',!s.page,'aria-label="Previous page"')}
    <span>${s.page+1} / ${n}${show?` <label>Show <select aria-label="Rows per page" id="rows-per-page" data-list="${key}">${choices}</select></label>`:''}</span>
    <span class="dots">${dots}</span>${button('next','Next ›',()=>move(s.page+1),'',s.page===n-1,'aria-label="Next page"')}</nav>`]
}
document.addEventListener('change',e=>{
  if(e.target.id!=='rows-per-page')return
  s.sizes[e.target.dataset.list]=+e.target.value
  s.page=0;paint(true);focusOn('#rows-per-page')
})
document.addEventListener('keydown',e=>{
  if(current!=='messages'||$('dialog[open]')||!$('.paginator'))return
  if(['PageUp','PageDown'].includes(e.key)){e.preventDefault();by(e.key==='PageUp'?'prev':'next').click()}
})
function decide(r,accept=true){
  if(r.answer||readOnly())return
  const conflict=accept&&[1,3].includes(r.idx)&&s.booked
  const name=actorNames[r.idx],verb=accept?'Accept':'Decline'
  const title=verb+' '+r.tag.toLowerCase()+'?'
  modal(title,`<div class="line">${icon(r.pic,36)}<strong class="grow">${r.title}</strong></div>
    <p>${r.explanation}</p>
    ${conflict?'<p role="alert" class="danger">You’re already in a party for this afternoon. Leave it to join another.</p>':''}
    <div class="line">${act('Cancel',closeModal)}${conflict?act('View party',()=>party(s.booked)):
      act(verb,()=>{
        if(s.fail){s.fail=false;modal('Could not save',`<p>Your invitation is still open.</p><div class="line">${act('Cancel',closeModal)}${act('Try again',()=>decide(r,accept),'primary')}</div>`);return}
        r.fresh=false
        r.answer=accept?['Friends with '+name,'Joined the party','Preparing replay…','Joined the raid'][r.idx]:'Declined'
        if(accept&&[1,3].includes(r.idx))s.booked=r
        if(accept&&r.idx===2)setTimeout(()=>{r.answer='Replay ready';if(current==='messages'&&!$('dialog[open]')&&s.rows[0].includes(r))paint()},1000)
        paint();focusOn('#answer-'+r.id,true)
        toast(accept?'Accepted · '+r.answer:'Invite declined.')
      },accept?'primary':'danger')}</div>`)
}
function party(r){
  modal(r.tag==='Raid invite'?'Your raid':'Your party',`<h3>${r.idx===1?'Troll Hall':'Ironwake Redoubt'}</h3>
    <p>${actorNames[r.idx]} · Leader</p><p class="good">Aster · Accepted</p><p>${r.explanation}</p>
    <div class="line">${act('Back to messages',closeModal)}${act('Open Schedule',()=>go('schedule'))}</div>`)
}
function inviteButtons(r){
  if(!r.answer)return button('accept-'+r.id,'Accept',()=>decide(r),'primary',readOnly())+
    button('decline-'+r.id,'Decline',()=>decide(r,false),'',readOnly())
  const done=['Expired','Declined'].includes(r.answer)
  return `<strong tabindex="-1" id="answer-${r.id}" class="${done?'muted':'good'}">${done?'':'✓ '}${r.answer}</strong>`+
    (done?'':r.idx===2?(r.answer==='Replay ready'?act('Watch replay',()=>playSample(0,'Friendly spar')):''):
      r.idx===0?act('View profile',()=>{window.actor='Galen';go('profile')}):act('View party',()=>party(r)))
}
function showInvite(r){
  modal(r.tag,`<h3>${r.title}</h3><p>${r.explanation}</p><div class="line">${inviteButtons(r)}</div>`)
}
function wear(name){
  if(s.fail){s.fail=false;modal('Could not wear '+name,act('Try again',()=>wear(name)));return}
  s.worn=name;paint();toast(name?'You now wear '+name+'.':'Title removed.')
}
function titles(){
  modal('Choose a title',`<div class="stack">${earned.map(n=>button('title-'+n.replaceAll(' ',''),n+(n===s.worn?' · Worn ✓':''),()=>wear(n),n===s.worn?'accent':'',readOnly())).join('')}
    ${button('remove-title','Remove title',()=>wear(''),'',!s.worn||readOnly())}</div>`)
}
function noteActions(r){
  if(r.invite?.answer)return inviteButtons(r.invite)
  if(r.invite)return button('see-'+r.id,r.invite.action,()=>showInvite(r.invite))
  if(r.id==='history')return act('Choose a title',titles)
  if(r.id==='home')return act('Open invitation',()=>modal('Visit Galen’s home',`<p>Galen invited you to visit their home. The invitation lasts 48 hours.</p>
    <div class="line">${act('Back to messages',closeModal)}${act('Visit home',()=>go('home',4),'primary')}</div>`))
  if(r.id==='spar')return act('Watch replay',()=>playSample(0,'Friendly spar'))
  if(r.watch)return act(r.watch,()=>playSample(1,r.id==='dungeon'?'Sample bout · Trip':'Arena'))
  return ''
}
const patchLink=r=>!r.patch?'':button('patch-'+r.id,'Patch '+r.patch,()=>subpage('patches',r.patch),'patch-number')
function row(r){
  const note=!!tabIndex,invite=r.idx!==undefined
  const dot=r.fresh?'<span class="dot" aria-hidden="true">● </span><span class="sr-only">Unread </span>':''
  const title=dot+escapeText(r.title)
  const tag=r.tag||filters[1][r.group]
  const cls=['Team reply','Receipt'].includes(tag)?'good':r.group===1&&!note?'violet':invite||r.group===4&&!note?'sky':''
  const tail=r.id==='history'?`<div class="line title-chips">${earned.map(n=>`<span class="pill ${n===s.worn?'gold':''}">${n}${n===s.worn?' ✓':''}</span>`).join('')}</div>${s.worn?`<p>You now wear ${s.worn}.</p>`:''}`:
    r.wear?`<div class="line"><strong class="gold">Title earned · ${r.wear}</strong>${button('wear-'+r.id,s.worn===r.wear?'Worn ✓':'Wear',()=>wear(r.wear),'',readOnly()||s.worn===r.wear,`aria-label="Wear ${r.wear}" aria-pressed="${s.worn===r.wear}"`)}</div>`:''
  return `<article class="card letter ${r.fresh?'fresh':''}">
    <div class="stamp">${icon(r.pic,30)}</div>
    <div class="mail-copy">
      <div class="meta"><small class="${cls}">${tag}</small>${patchLink(r)}<time>${r.date||'10 Oct'}</time></div>
      ${note||invite?`<div class="letter-title">${title}</div>`:button('letter-'+r.id,title,()=>openLetter(r),'read-link')}
      ${r.preview?`<p class="${note||invite?'':'snippet'}">${escapeText(r.preview)}</p>`:''}
      ${tail}${r.failed?'<p class="danger">Could not mark. Try again.</p>':''}
    </div>
    <div class="letter-actions">${note?noteActions(r):(invite?inviteButtons(r):'')+(r.fresh?readButton(r):'')}</div></article>`
}
function footer(mine=false){
  const total=counts(s.rows[0].filter(r=>r.id==='reply'))
  return `<div class="post-tools"><div class="line">
    ${button('send-feedback','Send feedback',compose,'gold',readOnly())}
    ${mine?`<span class="muted">${s.left} left today</span>`:
    button('my-feedback','My feedback'+(total?' '+badge(total):''),()=>subpage('mine'),'',
      false,`aria-label="My feedback, ${total} new answers"`)}</div></div>`
}
const categories={Bug:'Something is broken or shows a wrong number.',Idea:'Something you would like in the game.',Balance:'Something feels too strong, too weak or unfair.',Other:'Anything else.'}
function compose(){
  modal('Send feedback',`<form class="stack feedback-form">
    <p>Tell the team what you found or what you would like to see.</p>
    <fieldset class="category"><legend>What is it about?</legend>${Object.keys(categories).map(name=>`<label><input type="radio" name="kind" value="${name}" ${name==='Idea'?'checked':''}><span>${name}</span></label>`).join('')}</fieldset>
    <p id="hint"></p>
    <label>Your message<textarea rows="4" id="draft" maxlength="1000"></textarea></label>
    <div class="between muted"><span id="problem"></span><span id="length"></span></div>
    <label><input id="include" type="checkbox" checked> Include game details</label>
    <div id="attached"><button type="button" id="reveal" aria-expanded="false">What is sent?</button>
    <p id="context" hidden>Patch 2.0.3 · Screen Messages · Device ${innerWidth<=700?'phone':'desktop'} · Window ${innerWidth} × ${innerHeight} · Sent at ${new Date().toLocaleTimeString()}</p></div>
    <p>The team sees your gladiator’s name. The answer comes to your messages.</p>
    <p>${s.left?'You can send 5 a game day · '+s.left+' left today.':'You have sent 5 today. Try again next game day.'}</p>
    <span class="danger" role="alert" id="send-error"></span>
    <div class="line">${act('Cancel',closeModal)}<button class="primary" id="submit-feedback">Send</button></div>
  </form>`)
  const form=$('.feedback-form'),field=by('draft')
  form.oninput=()=>{
    const kind=form.elements.kind.value,len=[...field.value.trim()].length
    by('hint').textContent=categories[kind]
    field.placeholder=kind==='Bug'?'What happened? What did you expect? What were you doing?':'Write it in your own words. The team reads every message.'
    by('attached').hidden=!by('include').checked
    by('length').textContent=[...field.value].length+' / 1,000'
    by('problem').textContent=len&&len<10?'Write at least 10 characters.':'Please do not include passwords or personal details.'
    by('submit-feedback').disabled=len<10||!s.left
  }
  form.oninput()
  by('reveal').onclick=e=>{
    const hidden=by('context').hidden=!by('context').hidden
    e.target.textContent=hidden?'What is sent?':'Hide'
    e.target.setAttribute('aria-expanded',String(!hidden))
  }
  form.onsubmit=e=>{
    e.preventDefault()
    if(by('submit-feedback').disabled)return
    if(s.fail){s.fail=false;by('send-error').textContent='Could not send. Your text is still here. Try again.';return}
    s.feedback.unshift([form.elements.kind.value,field.value.trim(),'Sent']);s.left--
    closeModal();paint()
    modal('Feedback sent',`<p>Thanks — your feedback was sent. The team’s answer will arrive in your messages.</p><p>${s.left} left today</p>
      <div class="line">${act('See my feedback',()=>subpage('mine'))}${act('Close',closeModal,'primary')}</div>`)
  }
}
function myFeedback(){
  const [list,pager]=pageOf(s.feedback,'feedback',6)
  const reply=s.rows[0].find(r=>r.id==='reply')
  return {body:`<p>${s.feedback.length} sent · ${s.feedback.filter(r=>r[2]==='Answered').length} answered</p>`+
    (list.map(([type,text,status],i)=>`<details class="card" id="feedback-${i}"><summary data-status="${status}">${type} · 10 Oct · ${status}${status==='Answered'&&reply?.fresh?' · New answer':''} · ${escapeText(text.slice(0,40))}</summary>
      <div class="stack"><strong>${escapeText(text)}</strong><p class="answer-line">${status==='Answered'?reply?.preview||'The answer is in your messages.':status==='Read'?'The team has read it. An answer arrives in your messages if it needs one.':'Sent. The team has not opened it yet.'}</p></div></details>`).join('')||'<p>You have not sent any feedback yet.</p>')+
    '<p>Sent → Read → Answered. Answers also arrive as a message.</p>',dock:footer(true)+pager}
}
document.addEventListener('click',e=>{
  if(!e.target.matches('summary[data-status=Answered]')||readOnly())return
  const r=s.rows[0].find(r=>r.id==='reply')
  if(!r)return
  r.fresh=false;e.target.textContent=e.target.textContent.replace(' · New answer','')
})
// Compact local version of the change-look dialog reached from Patch 1.2.
function changeLook(){
  const before=s.look||[0,0,0,0,0],draft=[...before]
  const groups=['Body','Hair','Skin','Hair colour','Clothes']
  const opts=[['Male','Female'],['Short','Long','Ponytail','Bald'],
    ['#f8d6ac','#c89067','#955d40','#59352e'],['#976438','#441f16','#d9a14b','#242235'],['#3987c2','#cd4135','#417f4b','#98539d']]
  modal('Change your look',`<p>Free for now, as often as you like. Changing your look will cost something in the future.</p>
    <div class="look-mock"><div id="look-preview"></div>
    <div class="stack">${groups.map((name,i)=>`<div role="group" aria-label="${name}"><small>${name}</small>
      <div class="line">${opts[i].map((item,j)=>`<button data-choice="${i},${j}" ${i<2?'':`aria-label="${name} ${j+1}"`}>${i<2?item:`<span class="swatch" style="background:${item}"></span>`}</button>`).join('')}</div></div>`).join('')}</div>
    </div>
    <p id="look-result" class="danger" role="alert"></p>
    <div class="line">${act('Cancel',closeModal)}<button class="primary" id="save-look">Save look</button></div>`)
  const sync=()=>{
    const suffix=draft[0]?'-female':''
    const layers=['body'+suffix,'cloth'+suffix,['hair','hair-long','hair-ponytail',null][draft[1]]]
    const tints=['brightness('+(1.18-draft[2]*.18)+')',
      ['hue-rotate(170deg)','hue-rotate(-10deg)','hue-rotate(80deg)','hue-rotate(250deg)'][draft[4]],
      ['none','brightness(.6)','brightness(1.6)','brightness(.38)'][draft[3]]]
    by('look-preview').innerHTML=`<span class="paperdoll">${layers.map((k,i)=>!k?'':sprite('gladiators',k+'/idle/se/0','100%').replace('style="','style="filter:'+tints[i]+';')).join('')}</span>`
    for(const b of document.querySelectorAll('[data-choice]')){
      const [i,j]=b.dataset.choice.split(',').map(Number)
      b.setAttribute('aria-pressed',String(draft[i]===j))
      b.onclick=()=>{draft[i]=j;sync()}
    }
    by('save-look').disabled=before.every((v,i)=>draft[i]===v)
  }
  sync()
  by('save-look').onclick=()=>{
    if(readOnly()){by('look-result').textContent='Look changes are unavailable in this preview. Your look is unchanged.';return}
    s.look=draft;closeModal();toast('Look saved in this preview.')
  }
}
function subview(){
  const r=s.detail
  if(s.view==='mine')return myFeedback()
  if(s.view==='event'){
    const ended=r.id==='end'
    return {body:`<article class="card stack post-paper"><small>Limited-time event</small><h2>${r.title}</h2>
      <p>${ended?'You keep the skins you bought and the titles you earned.':'Win an expedition on 3 different game days during Winter at camp.'}</p>
      <strong class="gold">${ended?3:1} of 3 game days</strong>
      <div class="line">${ended?act('View in Cosmetics',()=>go('gladiator',7))+act('Choose a title',titles):
        act('View event shop',()=>go('shop'))+act('Open Schedule',()=>go('schedule'))}</div></article>`,dock:footer()}
  }
  if(s.view==='patches'){
    const [list,pager]=pageOf(patches,'patches',8)
    return {body:`<p>You are playing <b>Patch 2.0.3</b>${variant==='overflow'&&!s.reloaded?' · A new patch is out. '+act('Reload',()=>{s.reloaded=true;paint();toast('Preview refreshed.')}):''}</p>`+
      list.map(([id,title,changes])=>{
        const note=s.rows[0].find(m=>m.patch===id)
        return `<details class="card" id="patch-${id.replaceAll('.','-')}" ${id===r?'open':''}>
          <summary>Patch ${id} · ${escapeText(title)}</summary><ul class="patch-copy">${changes.map(t=>`<li>${escapeText(t)}</li>`).join('')}</ul>
          ${note?act('Read the patch note ›',()=>openLetter(note),'gold'):''}</details>`
      }).join(''),dock:pager}
  }
  return {body:`<article class="card stack post-paper">
    <div class="line">${icon(r.pic,36)}<small>${r.tag}</small>${patchLink(r)}<span class="muted">${r.date||'10 Oct'}</span></div>
    <h2>${escapeText(r.title)}</h2>${r.body||'<p>'+escapeText(r.preview)+'</p>'}
    ${r.id==='look'?`<div>${button('change-look','Change look',changeLook,'primary',variant==='readonly')}</div>
      <p><strong>Free for now</strong>, as often as you like. This is temporary: changing your look will cost something in the future.</p>`:''}
    ${['event','end'].includes(r.id)?act('View event',()=>subpage('event',r),'primary'):''}</article>`}
}
function render(){
  if(variant==='visitor')return {strip:pageHead('Player menu'),funds:'Visitor',body:`<article class="card stack"><h3>Sign in to see this panel</h3>${link('account')}</article>`}
  const [mail,notes]=s.rows, t=tabIndex, label=t?'Notifications':'Inbox'
  const basic={title:'Messages',icon:'results'}
  if(!isList())return {...basic,canBack:true,strip:pageHead(({letter:'Message',patches:'Patch history',mine:'My feedback',event:'Event'})[s.view],button('inbox-back','‹ Back to messages',returnList)),...subview()}
  const list=groupRows(),unread=s.rows[t].filter(r=>r.fresh)
  const count=counts(list),n=list.length
  const meta=`${n} ${n===1?'item':'items'} · ${count?count+' new':'all read'}`
  const all=button('mark-all','Mark all as read'+(!t&&unread.length?' ('+unread.length+')':''),()=>mark(unread,true),'gold',readOnly()||!unread.length||s.busy,`title="All ${tabs[t].toLowerCase()}, across filters"`)
  const header=pageHead(label+` <span class="inbox-info">${meta}</span>`,`<div class="line">${all}${sectionTurn(tabs,t)}</div>`)
  const strip=header+filterStrip()
  if(['loading','error'].includes(variant))return {...basic,strip:pageHead(label,sectionTurn(tabs,t))+sectionTabs(tabs,t),
    body:variant==='loading'?loadingCard(tabs[t].toLowerCase()):errorCard(tabs[t].toLowerCase(),()=>state('normal'))}
  const [slice,pager]=pageOf(list,tabs[t],t?6:3)
  const empty=s.filter?`<h3>No ${filters[t][s.filter].toLowerCase()} yet.</h3><div>${act('Show all',()=>selectGroup(0))}</div>`:
    t?'<h3>No results yet.</h3><p>What your training and expeditions earn shows here.</p>':'<h3>No messages yet.</h3>'
  return {...basic,strip,body:
    (readOnly()?'<p class="gold">Read-only · Changes are unavailable in this preview.</p>':'')+
    (s.banner?`<div class="line" role="alert">${s.banner}${button('retry-mark','Try again',()=>mark(s.retry,true))}</div>`:'')+
    (slice.map(row).join('')||`<article class="card stack">${empty}</article>`),
    dock:(variant==='fixture'?'':footer())+pager}
}
pages.messages.tabs=tabs
runStudy({
  name:'Messages',ids:['messages'],cases:{invites:'Invitations',blank:'Empty filter',expired:'Expired',failure:'Fail next action',fixture:'Fixture only',visitor:'Visitor'},
  captures:{messages:'Messages',notifications:'Notifications',letter:'Patch note',patches:'Patch history','old/messages-send':'Send feedback','old/messages-my':'My feedback','old/notifications-invite':'Invitation'},
  before:()=>s.view==='patches'?'patches':s.view==='letter'?'letter':s.view==='mine'?'old/messages-my':tabIndex?'notifications':'messages',
  route:(id,i)=>id==='notifications'?['messages',1]:id==='messages'&&i>1?['messages',0]:[id,i],
  enter:(id,i)=>selectTab(i),turn:selectTab,reset,render,back:returnList,
  phone:()=>({filter:s.filter}),
  afterState:v=>{if(v==='confirm')decide(s.rows[0].find(r=>r.idx===1))},
  painted:reset=>{
    if(reset&&s.view==='patches')$('#content details[open]')?.scrollIntoView({block:'nearest'})
    const head=$('#strip .pageHead')
    if(head)head.classList.add('mark-bar')
  },
  close:()=>{
    if(s.seen&&!readOnly())for(const r of s.rows[1])r.fresh=false
    if(!isList())returnList()
    selectTab(s.rows[0].some(r=>r.fresh)||!counts(s.rows[1])?0:1)
  }
})
})()
