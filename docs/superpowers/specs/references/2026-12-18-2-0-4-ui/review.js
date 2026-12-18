// Extend the approved, local camp study. The original rail, atlas helpers and other
// destinations stay usable. These two sheets grew since 16 Dec, with unchanged frame positions.
Object.assign(atlases.icons,{image:'ui/icons.95947f302c.png',height:244})
Object.assign(atlases.pets,{image:'actors/pets.4a41653e0f.png',height:3968,width:3584})
const legacy = {paint,turn,go,back,state,closeBook,compare,showProof,phoneView,chooser}
const q = new URLSearchParams(location.search)
const $ = selector => document.querySelector(selector)
const setOptions = (node, pairs, value) => {
  node.replaceChildren(...Object.entries(pairs).map(([k,v])=>new Option(v,k)))
  node.value=value
}
const focusOn = (selector, scroll=false) => {
  const target = $(selector)
  target?.focus({preventScroll:true})
  if(scroll) target?.scrollIntoView({block:'nearest'})
}
const keyed = (id,html,attrs='') => html.replace('<button ',`<button id="${id}" ${attrs} `)
const button = (id,label,fn,style='',disabled=false,attrs='') =>
  keyed(id,act(label,fn,style),(disabled?'disabled ':'')+attrs)
const loadingCard = label => `<article role="status" class="card stack"><h3>Loading ${label}…</h3><progress aria-label="Loading"></progress></article>`
const errorCard = (label,retry) => `<article class="card stack" role="alert"><h3>Couldn’t load ${label}</h3>
  <p>Check your connection and try again.</p><div>${act('Try again',retry,'primary')}</div></article>`
const pageHead = (name,extra='') => `<div class="pageHead"><h2>${name}</h2>${extra}</div>`
function sectionTabs(names,active,labels=names) {
  return `<div class="tabs" role="tablist">${names.map((text,n)=>button('section-'+n,text,()=>turn(n),'',false,
    `role="tab" aria-label="${escapeText(labels[n])}" aria-selected="${n===active}" tabindex="${n===active?0:-1}"`)).join('')}</div>`
}
function sectionTurn(names,i) {
  return `<div class="turn">${button('previous-section','‹',()=>turn(i-1),'',!i,'aria-label="Previous section"')}
    <span>${i+1} / ${names.length}</span>${button('next-section','›',()=>turn(i+1),'',i===names.length-1,'aria-label="Next section"')}</div>`
}

function runStudy(screen) {
  const active=()=>screen.ids.includes(current)
  const startId=screen.ids[0]
  const studyChoices={normal:'Player',loading:'Loading',empty:'Empty',error:'Error',confirm:'Confirm',
    overflow:'Overflow',readonly:'Read-only',...screen.cases}
  const originalShots=()=>!active()
  Object.assign(prefs,{size:'medium',width:'standard',place:'left',lists:'scroll'})
  savePrefs=()=>paint() // design controls are per preview
  state=value=>{
    if(!active()) return legacy.state(value)
    if(by('popup').open) closeModal()
    variant=value;by("toast").hidden=true
    screen.reset(value)
    paint(true)
    screen.afterState?.(value)
  }
  turn=i=>{
    if(!active())return legacy.turn(i)
    if(i<0||i>=pages[current].tabs.length)return
    screen.turn(i)
    paint(true)
    focusOn('#section-'+tabIndex)
  }
  go=(id,i=0,record=true)=>{
    const next=screen.route?.(id,i) || [id,i]
    if(record && typeof current!=='undefined' && active()) screen.leave?.(next[0])
    if(screen.ids.includes(next[0]) && record)screen.enter?.(...next)
    legacy.go(...next,record)
  }
  back=()=>{
    if(by('popup').open)return closeModal()
    if(active()&&screen.back?.())return
    legacy.back()
  }
  closeBook=()=>{
    if(active())screen.close?.()
    legacy.closeBook()
    by('launcher').textContent='☰　'+(active()?screen.name:'Menu')
    by('launcher').onclick=()=>{if(active()){go(current,tabIndex,false);screen.reopen?.()}else chooser()}
  }
  // Camp's Escape handler delegates to back only when it knows a previous menu.
  document.addEventListener('keydown',e=>{
    if(!active() || $('dialog[open]') || e.defaultPrevented || !by('mirror').hidden || by('book').hidden)return
    if(e.key==='Escape'){e.preventDefault();back()}
    else if(e.target.closest('#strip .tabs')&&['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){
      e.preventDefault()
      const n=pages[current].tabs.length
      turn(e.key==='Home'?0:e.key==='End'?n-1:(tabIndex+(e.key==='ArrowRight'?1:-1)+n)%n)
    }
  },true)
  paint=(reset=false)=>{
    const dock=by('dock')
    dock.hidden=true
    dock.replaceChildren()
    delete by('panel').dataset.study
    if(!active()){
      setOptions(by('states'),choices,variant)
      legacy.paint(reset)
      return
    }
    const el=by('content'), top=reset?0:el.scrollTop
    const focusId=document.activeElement.id
    const opened=reset?[]:[...el.querySelectorAll('details[open]')].map(d=>d.id).filter(Boolean)
    callbacks.clear()
    document.body.className=[prefs.width,prefs.place,variant].join(' ')
    document.documentElement.style.fontSize=({small:13.5,medium:15,large:17})[prefs.size]+'px'
    by('panel').dataset.study=startId
    const view=screen.render()
    const title=view.title||screen.name
    document.title=title+' · Cloudiator 2.0.4'
    by('identity').innerHTML=icon(view.icon||pages[current].icon||current,43)+`<div><small>Cloudiator · Camp</small><h1>${title}</h1></div>`
    by('funds').innerHTML=view.funds??(icon('money',24)+' 100 gold　'+icon('renown',24)+' <span class="gold">25 renown</span>')
    by('rail').innerHTML=routesHtml(routes)
    by('strip').innerHTML=view.strip||''
    const selected=$('#strip [aria-selected=true]')
    if(selected){
      const parent=selected.parentElement
      parent.scrollLeft+=selected.getBoundingClientRect().left-parent.getBoundingClientRect().left-(parent.clientWidth-selected.clientWidth)/2
    }
    el.innerHTML=view.body
    if(view.dock){dock.innerHTML=view.dock;dock.hidden=false}
    by('back').disabled=!trail.length&&!view.canBack
    by('listMode').textContent=prefs.lists==='pages'?'Pages':'Scroll'
    by('listMode').title='Switch between scrolling and pages'
    by('size').textContent=prefs.size[0].toUpperCase()
    setOptions(by('states'),studyChoices,variant)
    for(const id of opened)if(by(id))by(id).open=true
    el.scrollTop=top
    if(reset)by('panel').focus({preventScroll:true})
    else if(focusId)by(focusId)?.focus({preventScroll:true})
    screen.painted?.(reset)
  }
  chooser=(all=true)=>{
    legacy.chooser(all)
    if(all)return
    const studies={messages:'Messages',build:'Build',trophies:'Trophies',schedule:'Schedule'}
    const links=Object.entries(studies).map(([file,label])=>
      button('study-'+file,label,()=>location.assign(file+'.html'),location.pathname.endsWith('/'+file+'.html')?'accent':''))
    by('pop').insertAdjacentHTML('afterbegin',`<div class="stack"><small>2.0.4 · Offline review</small><div class="line">${links.join('')}</div></div>`)
  }
  compare=()=>{
    if(originalShots())return legacy.compare()
    setOptions(by('captures'),screen.captures,screen.before())
    by('device').value=innerWidth<=700?'phone':'desktop'
    showProof()
    by('proof').showModal()
  }
  showProof=()=>{
    const name=by('captures').value, device=by('device').value
    if(originalShots() || name.startsWith('old/')){
      const id=name.replace('old/','')
      by('before').src='../2026-12-16-menus/captures/'+id+'-'+device+'.jpg'
      by('origin').textContent='16 Dec · '+(routed.includes(id)?'Local browser double':'Fixture')
    }else{
      by('before').src='captures/'+name+'-'+device+'.jpg'
      by('origin').textContent=screen.source||'18 Dec · Fixture'
    }
    by('origin').textContent+=' · '+(device==='phone'?'360 × 780':'1280 × 720')
  }
  phoneView=()=>{
    const path=active()?location.pathname:'../2026-12-16-menus/'+current+'.html'
    const params=new URLSearchParams({tab:tabIndex,state:variant,lists:prefs.lists,...(active()?screen.phone?.():{})})
    by('mirror').hidden=false
    $('#mirror iframe').src=path+'?'+params
    $('#mirror button').focus()
  }
  const initial=Object.hasOwn(studyChoices,q.get('state'))?q.get('state'):'normal'
  if(q.get('lists')==='pages')prefs.lists='pages'
  current=startId
  variant=initial
  screen.reset(initial,q)
  paint(true)
  screen.afterState?.(initial)
}
