// Offline design study. All changes stay in memory, except separate review preferences.
const pages={}, states={}, by=id=>document.getElementById(id)
const routes=['gladiator','schedule','inventory','shop','market','arena','tournaments','results','gladiators','home','settings']
const extras=['messages','notifications','info','daily','pass','account','profile','friends','role','title','replay','away']
const publicMenus=['gladiator','market','arena','tournaments','results','gladiators','settings','info','profile','replay','account','pass','shop']
const choices={normal:'Player',loading:'Loading',empty:'Empty',error:'Error',confirm:'Confirm',overflow:'Overflow',visitor:'Visitor'}
const captions={notifications:['notifications','invite'],gladiator:['gladiator','level','potions','attributes','worn','history','weapon','cosmetics','build'],inventory:['demo','shops','forge','shop'],shop:['featured','catalog','pets','cosmetics','home','bag','redeem'],home:['room','trophies','guests','room','visit'],schedule:['edit','plans','rotation','party','preparation'],arena:['standings','arena','prizes'],market:['market','sell','listings','history'],results:['results','everyone','rewards'],tournaments:['tournaments','bracket','placements'],settings:['settings','sound','names','seasonal','live'],messages:['messages','patch','my','send'],friends:['friends','requests','spars','blocked'],profile:['profile','compare','history'],info:['info','future'],title:['title','all']}
const prefs={place:'left',size:'medium',width:'standard',lists:'scroll',pinned:false,names:'When zoomed in',titles:'When zoomed in',music:30,sfx:60}
try{Object.assign(prefs,JSON.parse(localStorage.getItem('camp.review.preferences')))}catch{}
let current,tabIndex=0,variant='normal',trail=[],timer,callbackId=0,callbacks=new Map(),priorFocus,returnPoint
function sprite(k,name,width=36){
 const f=atlasFrames[k]?.[name]?.frame, a=atlases[k]
 if(!f||!a){console.warn('Missing art',k,name);return ''}
 const x=f.x/(a.width-f.w||1)*100,y=f.y/(a.height-f.h||1)*100
 return `<i aria-hidden="true" class="sprite" style="width:${typeof width==='number'?width+'px':width};aspect-ratio:${f.w}/${f.h};background-image:url('../../../../../public/assets/${a.image}');background-size:${a.width/f.w*100}% ${a.height/f.h*100}%;background-position:${x}% ${y}%"></i>`
}
function icon(id,size=28){return sprite('icons',routes.includes(id)?'menu-'+id:id,size)}
function escapeText(t){return String(t).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')}
function act(label,fn,cls=''){
 const key=++callbackId;callbacks.set(key,fn)
 return `<button type="button" data-action="${key}" class="${cls}" ${variant==='visitor'&&cls.split(' ').includes('write')?'disabled':''}>${label}</button>`
}
document.addEventListener('click',e=>{
 const a=e.target.closest('[data-action]')
 if(!a||a.disabled)return
 const fn=callbacks.get(+a.dataset.action)
 if(a.closest('#popup'))closeModal()
 if(!a.isConnected&&a.closest('#popup'))return
 fn?.(e)
})
function details(label,html){return `<details><summary>${label}</summary><div class="stack">${html}</div></details>`}
function more(html){return details('More',`<div class="line">${html}</div>`)}
function modal(title,html){
 priorFocus=document.activeElement
 by('popTitle').textContent=title
 by('pop').innerHTML=html
 by('popup').showModal();by('popup').scrollTop=0
}
function closeModal(){by('popup').close();priorFocus?.focus({preventScroll:true})}
function toast(text){clearTimeout(timer);by('toast').hidden=false;by('toast').textContent=text;timer=setTimeout(()=>by('toast').hidden=true,2800)}
function target(id){return id==='gladiator'?'My gladiator':pages[id]?.title||id}
function link(id,i=0,label=target(id),cls=''){return act(label,()=>go(id,i),cls)}
function allowed(id){return variant!=='visitor'||publicMenus.includes(id)}
function go(id,i=0,record=true){
 if(!pages[id])return toast('This panel is unavailable.')
 if(by('popup').open)closeModal()
 if(!allowed(id)&&record)return toast('Sign in to use this menu.')
 if(record&&current&&(id!==current||i!==tabIndex))trail.push([current,tabIndex,by('content').scrollTop,variant,window.actor])
 if(id!==current&&record&&variant!=='visitor')variant='normal'
 by('toast').hidden=true
 current=id;tabIndex=Math.max(0,Math.min(i,pages[id].tabs.length-1))
 by('book').hidden=false;by('launcher').hidden=true;by('veil').hidden=false
 paint(true)
}
function back(){
 if(by('popup').open)return closeModal()
 const point=trail.pop()
 if(!point)return closeBook()
 const [id,i,y,v,name]=point;variant=v;window.actor=name;go(id,i,false);by('content').scrollTop=y
}
function closeBook(){by('book').hidden=true;by('veil').hidden=true;by('launcher').hidden=false;by('launcher').onclick=()=>chooser();by('launcher').focus()}
function state(value){variant=value;paint(true)}
function savePrefs(){try{localStorage.setItem('camp.review.preferences',JSON.stringify(prefs))}catch{}paint()}
const shortLabels={'Level and stamina':'Level','Attributes and stats':'Stats','Worn equipment':'Worn','Plan a build':'Build','Regular schedule':'Regular','Day plans':'Day plans','Seasonal decorations':'Seasonal','Inventory and shops':'Inventory'}
function turn(i){if(i>=0&&i<pages[current].tabs.length){tabIndex=i;paint(true);by('strip').querySelector('[aria-selected=true]')?.focus({preventScroll:true})}}
function routesHtml(list){return list.filter(allowed).map(id=>`<button title="${target(id)}" aria-label="${target(id)}" class="route" ${current===id?'aria-current="page"':''} onclick="go('${id}')">${icon(pages[id].icon||id,27)}<span>${target(id)}</span></button>`).join('')}
function chooser(all=true){
 modal(all?'Camp menus':'Shortcuts',`<div class="stack">${all?routesHtml(routes):''}<small>Camp shortcuts</small>${routesHtml(extras)}
 ${all?'':routesHtml(routes)}<small>Camera</small><div class="line">${['Zoom in','Zoom out','Reset zoom'].map((v,i)=>act(v,()=>{prefs.zoom=i===2?1:Math.max(1,Math.min(2,(prefs.zoom||1)+(i?-0.2:0.2)));by('camp').style.transform='scale('+prefs.zoom+')';closeBook()})).join('')}</div></div>`)
}
function fallback(s){
 if(s.state==='loading')return `<article role="status" class="stack card"><h3>Loading ${target(current)}…</h3><progress aria-label="Loading"></progress></article>`
 if(s.state==='error')return `<article role="alert" class="stack card"><h3>Couldn’t load ${pages[current].tabs[tabIndex]}</h3><p>Check your connection. Your changes are still here.</p><div>${act('Try again',()=>state('normal'),'primary')}</div></article>`
 if(s.state==='visitor'&&!allowed(current))return `<div class="card stack"><h3>Watching as a visitor</h3><p>Sign in to use ${target(current)}.</p>${link('account',0,'Sign in with Google','primary')}${link('gladiators')}</div>`
}
function paint(reset=false){
 const p=pages[current],s=states[current]??={},i=tabIndex,el=by('content'),y=reset?0:el.scrollTop
 s.state=variant
 const opened=reset?[]:[...el.querySelectorAll('details[open]')].map(d=>d.querySelector('summary').textContent)
 const focus=document.activeElement?.innerText
 callbacks.clear()
 document.body.className=[prefs.width,prefs.place,variant].join(' ')
 document.documentElement.style.fontSize=({small:13.5,medium:15,large:17})[prefs.size]+'px'
 document.title=target(current)+' · Camp study'
 by('identity').innerHTML=icon(p.icon||current,43)+`<div><small>Cloudiator · Camp</small><h1>${target(current)}</h1></div>`
 const alt=current==='home'||(current==='gladiator'&&i===8)
 const noRenown=alt||['schedule','role','pass','daily','friends'].includes(current)
 by('funds').innerHTML=variant==='visitor'?'Visitor':icon('money',24)+(alt?' 300':' 100')+' gold　'+icon('renown',24)+' <span class="gold">'+(noRenown?'0':'25')+' renown</span>'
 by('rail').innerHTML=routesHtml(routes)
 const visible=p.tabs.map((t,j)=>j).filter(j=>variant!=='visitor'||!((current==='market'||current==='shop')&&j!==0||current==='gladiators'&&j===2||current==='profile'&&j===1||current==='results'&&j!==1||current==='tournaments'&&j===0))
 if(!visible.includes(i)){tabIndex=visible[0];return paint(true)}
 const multi=visible.length>1&&allowed(current)&&!(current==='gladiator'&&variant==='visitor')
 const idx=visible.indexOf(i)
 by('strip').innerHTML=`<div class="pageHead"><h2>${multi?p.tabs[i]:!allowed(current)?'Player menu':variant==='visitor'&&current==='gladiator'?'A legend awaits':p.tabs[i]}</h2>${multi?`<div class="turn"><button aria-label="Previous section" onclick="turn(${visible[idx-1]})" ${idx?'':'disabled'}>‹</button><span>${idx+1} / ${visible.length}</span><button aria-label="Next section" onclick="turn(${visible[idx+1]})" ${idx+1===visible.length?'disabled':''}>›</button></div>`:''}</div>${multi?`<div role="tablist" class="tabs">${visible.map(j=>`<button role="tab" aria-label="${p.tabs[j]}" aria-selected="${j===i}" tabindex="${j===i?0:-1}" onclick="turn(${j})">${shortLabels[p.tabs[j]]||p.tabs[j]}</button>`).join('')}</div>`:''}`
 const activeTab=by('strip').querySelector('[aria-selected=true]')
 if(activeTab){
  const tabs=activeTab.parentElement
  tabs.scrollLeft=activeTab.offsetLeft-tabs.offsetLeft-(tabs.clientWidth-activeTab.clientWidth)/2
 }
 let html=fallback(s)||p.render(i,s)
 if(variant==='overflow'&&['gladiator','settings','arena','market','results','gladiators','tournaments','schedule'].includes(current)){
   html=html.replace('Aster','Aster of the Black Mountains').replace('Gaius','Gaius the Unconquered')
 }

 el.innerHTML=html
 for(const d of el.querySelectorAll('details'))if(opened.includes(d.querySelector('summary')?.textContent))d.open=true
 el.scrollTop=y
 if(!reset&&focus)[...el.querySelectorAll('button')].find(b=>b.innerText===focus)?.focus({preventScroll:true})
 by('states').value=variant;by('back').disabled=!trail.length
 by('listMode').innerText=prefs.lists==='pages'?'Pages':'Scroll';by('size').innerText=prefs.size[0].toUpperCase()
 if(reset)by('panel').focus({preventScroll:true})
}
function compare(){
 const list=shots.filter(x=>x===current||x.startsWith(current+'-')||current==='shop'&&x.startsWith('inventory-')||current==='home'&&x==='notifications-invite')
 const pageShot=captions[current]?.[tabIndex]
 const wanted=variant==='visitor'?current+'-visitor':pageShot===current?current:current+'-'+(pageShot||'')
 const ordered=[...new Set([...list,...shots])]
 by('captures').innerHTML=ordered.map(x=>`<option value="${x}">${x.replaceAll('-',' ')}</option>`).join('')
 const counterpart=(current==='shop'&&tabIndex===4)?'home-room':(current==='inventory'&&tabIndex===3)?'shop':(current==='market'&&tabIndex===3)?'market-listings':(current==='home'&&tabIndex===0&&variant==='empty')?'home-build':null
 by('captures').value=counterpart||(list.includes(wanted)?wanted:list.includes(current)?current:list[0]||'field')
 by('device').value=innerWidth<=700?'phone':'desktop';showProof();by('proof').showModal()
}
function showProof(){
 const k=by('captures').value
 by('before').src='captures/'+k+'-'+by('device').value+'.jpg'
 by('origin').textContent=(routed.includes(k)?'Local browser double':'Fixture')+' · '+(by('device').value==='phone'?'360 × 780':'1280 × 720')
}
function phoneView(){
 by('mirror').hidden=false;by('mirror').querySelector('iframe').src=current+'.html?tab='+tabIndex+'&state='+variant
}
document.addEventListener('keydown',e=>{
 if(document.querySelector('dialog[open]'))return
 if(e.defaultPrevented)return
 if(e.key==='Escape'){if(!by('mirror').hidden)by('mirror').hidden=true;else if(trail.length)back();else closeBook()}
 if(e.target.closest('.tabs')&&['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){
  e.preventDefault();turn(e.key==='Home'?0:e.key==='End'?pages[current].tabs.length-1:tabIndex+(e.key==='ArrowRight'?1:-1))
 }
})
function start(id){
 const q=new URLSearchParams(location.search)
 by('states').innerHTML=Object.entries(choices).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')
 go(id,Number(q.get('tab'))||0);if(q.get('state') in choices)state(q.get('state'))
}
