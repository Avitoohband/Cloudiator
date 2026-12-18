// Offline camp review. Nothing here contacts a shop, changes a save, or starts a timer.
;(() => {
  const action = (label, fn, off = false, cls = '') =>
    off ? `<button disabled class="${cls}">${label}</button>` : act(label, fn, cls)
  const patch = (obj, values, message) => () => {
    Object.assign(obj, values)
    paint()
    if (message) toast(message)
  }
  const link = (label, page, i = 0, cls = '') => act(label, () => go(page, i), cls)
  const choice = (options, current, select) => '<div class="line trade-choices">' + options.map((name, pos) =>
    act(name, () => select(name, pos), current === name ? 'trade-picked' : '')).join('') + '</div>'
  const confirm = (title, copy, label, done, cancel = 'Cancel') =>
    modal(title, `<div class="stack">${copy}<div class="line">${act(cancel, closeModal)}${act(label, done, 'primary write')}</div></div>`)
  const pic = (name, width = 32) => sprite('icons', name, width)
  const titleCase = str => str[0].toUpperCase() + str.slice(1)
  const esc = text => String(text).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

  // House art reads the same trimmed rectangles and destination coordinates as house-review.
  const rooms = ['Home plot', 'Lodge', 'Trophy room', 'Great hall']
  const costs = [0, 0, 60, 150]
  const styles = ['classic', 'firebird', 'frostglass', 'wildthorn']
  const trophies = [
    ['wanderer', 'Wayfarer’s pack', 'Win 10 expeditions.'],
    ['bloodied', 'Arena pennant', 'Win an Arena evening.'],
    ['den-breaker', 'Den breaker’s fang', 'Beat the Alpha of the Den.'],
    ['warlords-end', 'Warlord’s standard', 'Beat the Raider Warlord.'],
    ['kingslayer', 'Troll King’s crown', 'Beat the Troll King.'],
    ['finalist', 'Finalist’s shield', 'Reach a tournament final.'],
    ['victor', 'Victor’s cup', 'Win a tournament.'],
    ['aerie-rescuer', 'Tavin’s signal lantern', 'Save Prince Tavin.']
  ]
  const homeName = id => homeArt.skins.styles[id].name
  const home = { tier: 1, gold: 300, view: 'Inside', mix: {style: 'classic'}, saved: {style: 'classic'}, history: [], placed: {}, invites: [] }
  function house(tier, view, mix, placed = {}, visit = '', spotFn) {
    const side = view.toLowerCase()
    const {width: w, height: h, order} = homeArt.skins[side]
    const layer = (id, x, y, atlas = 'homes') => {
      const {frame, anchorPx} = atlasFrames[atlas][id]
      return `<foreignObject x="${x - anchorPx.x}" y="${y - anchorPx.y}" width="${frame.w}" height="${frame.h}">${sprite(atlas, id, frame.w)}</foreignObject>`
    }
    const room = homeArt.tiers[tier]
    let art = order.map(part => {
      const piece = homeArt.skins.styles[mix[part] || mix.style].tiers[tier][side][part]
      return layer(piece.frame, piece.x, piece.y)
    }).join('')
    const figure = sleeping => ['body-female','cloth-female','hair',...(sleeping ? ['held'] : [])]
      .map(key => layer(key + (sleeping ? '/sleep/se/0' : '/idle/se/0'), 0, 0, 'gladiators')).join('')
    let pins = ''
    if (side === 'inside') {
      if (visit === 'Resting') art += `<g transform="translate(146 72) scale(-1 1)">${figure(true)}</g>`
      for (const {spot, x, y, standX, standY} of [...room.spots].sort((a,b) => a.standY - b.standY)) {
        art += layer(room.stand, standX, standY)
        if (placed[spot]) art += layer(homeArt.trophies[placed[spot]], standX, standY - 15)
        if (spotFn && (!visit || placed[spot])) pins += `<span style="left:${100*x/w}%;top:${100*y/h}%">${act(spot, () => spotFn(spot))}</span>`
      }
      if (visit) art += `<g transform="translate(199 159) scale(.75)">${figure(false)}</g>`
    }
    return `<div class="trade-scene"><svg role="img" aria-label="${homeName(mix.style)} · ${rooms[tier]} · ${view}" viewBox="0 0 ${w} ${h}">${art}</svg>${pins}</div>`
  }
  function build(tier) {
    const cost = costs[tier]
    confirm(tier === 1 ? 'Build your lodge?' : 'Upgrade to ' + rooms[tier],
      house(tier, 'Inside', home.saved, home.placed) + `<p>${cost ? cost + ' gold' : 'Free'} · ${2*tier} trophy spots</p>
      <p>${cost ? 'Your trophies stay where they are.' : 'Your lodge opens right away.'}</p>`,
      cost ? 'Upgrade for ' + cost + ' gold' : 'Build lodge', patch(home, { tier, gold: home.gold - cost, plotBuilt: true }, cost ? 'Home upgraded.' : 'Lodge built.'))
  }
  function trophyList() {
    const selected = home.spot
    const here = home.placed[selected]
    return `<div class="card stack"><h3>Trophy spots</h3>
      ${choice(Array.from({length: home.tier*2}, (_,j) => 'Spot ' + (j+1)), 'Spot ' + selected,
        (_,j) => patch(home,{spot:j+1})())}
      <p>${selected ? (here ? trophies.find(row => row[0] === here)[1] : 'Empty') : 'Choose a trophy spot.'}</p>
      ${here ? act('Put away', () => {delete home.placed[selected]; paint()}, 'write') : ''}</div>
      <h3>Choose a trophy</h3>${trophies.map(([id, name, need],i) => {
        const before = Object.keys(home.placed).find(k => home.placed[k] === id)
        const verb = before ? here ? 'Swap trophies' : 'Move trophy' : 'Place trophy'
        const item = sprite('homes', homeArt.trophies[id], 36) +
          `<span><strong>${name}</strong><br>${before ? 'Spot ' + before : i < 2 ? 'Earned' : need}</span>`
        return action(item, () => confirm(name,
          `<p>${here ? (before ? 'Swap with ' : 'Put away ') + trophies.find(row => row[0] === here)[1] + ' and p' : 'P'}lace ${name} on spot ${selected}.</p>`,
          verb, () => {
            if (before && here) home.placed[before] = here
            else if (before) delete home.placed[before]
            home.placed[selected] = id
            paint()
          }), i >= 2 || !selected || id === here, 'line write trade-trophy')
      }).join('')}`
  }
  function guests(s) {
    if (!home.open) return `<div class="card stack"><h3>Private home</h3><p>Only you can open your home.</p>${act('Allow invitations', patch(home, {open:true}), 'primary write')}</div>`
    const friends = s.state === 'overflow' ? ['Galen','Lucilla','Otho','Gaius','Cassia','Mira','Titus'] : ['Galen']
    return `<div class="card stack"><h3>Invitations are on.</h3><p>Only friends you invite can visit.</p>
      ${act('Close home to guests', () => confirm('Close your home to guests?', '<p>All open invitations will end.</p>',
        'Close home to guests', patch(home, {open:false, invites:[]})), 'write')}</div>
      <div class="card stack"><h3>Open invitations</h3>
      ${home.invites.map(name => `<div class="between"><span>${name} · 48 hours</span>${act('End invite',
        () => confirm('End ' + name + '’s invitation?', '<p>They won’t be able to visit.</p>', 'End invite', patch(home,
          {invites:home.invites.filter(n=>n!==name)}, 'Invitation ended.')), 'write')}</div>`).join('') || '<p>No open invitations.</p>'}</div>
      <div class="card stack"><h3>Invite a friend</h3>
      ${friends.slice(0, home.all ? friends.length : 3).map(name => home.invites.includes(name) ? '<p>' + name + ' · Invitation sent.</p>' :
        action('Invite ' + name, () => confirm('Invite ' + name + ' to visit?', '<p>They can visit for 48 hours.</p>', 'Send invitation',
          patch(home,{invites:[...home.invites,name]},'Invitation sent.')), home.invites.length >= 5, 'primary write')).join('')}
      ${friends.length > 3 && !home.all ? act('Show more', patch(home,{all:true})) : ''}${link('Open Friends','friends')}</div>`
  }
  function visits(s) {
    const leave = () => {home.visiting = false; back()}
    if (s.state === 'empty' || home.declined) return `<div class="card stack"><h3>Invitation ended</h3><p>This invitation has expired or the home is closed.</p>${act('Back to camp', leave)}</div>`
    if (!home.visiting && s.state !== 'visitor') return `<div class="card stack"><h3>Galen invited you to visit their home.</h3>
      <p>Open for 48 hours</p><div class="line">${act('Decline', patch(home,{declined:true}),'write')}
      ${act('Visit home', patch(home, {visiting:true, rest:'Resting'}),'primary')}</div></div>`
    return `<div class="grid"><div class="stack">${house(3, 'Inside', {style:'wildthorn'}, {1:'wanderer'}, home.rest || 'Resting', () => patch(home,{inspect:true})())}
      <span class="muted">Host preview</span>${choice(['Resting','Away'],home.rest || 'Resting',rest=>patch(home,{rest})())}</div>
      <div class="card stack"><h3>Galen’s home</h3><p>You’re visiting. Great hall · 1 of 6 trophy spots</p>
      ${act('Spot 1 · Wayfarer’s pack', patch(home,{inspect:true}))}${home.inspect ? '<p>Win 10 expeditions.</p>' : ''}
      ${act('Leave home', leave, 'primary')}</div></div>`
  }
  function decorate() {
    const part = home.part || 'style'
    const set = id => {
      home.history.push({...home.mix})
      home.mix = part === 'style' ? {style:id} : {...home.mix,[part]:id}
      home.original = false
      paint()
    }
    const parts = {style:'House', roof:'Roof', door:'Door', furniture:'Furniture', banner:'Wall banners', rug:'Rug'}
    return `<div class="card stack"><h3>Decorate</h3>
      ${choice(Object.values(parts),parts[part],(_,j)=>patch(home,{part:Object.keys(parts)[j],view:j===1?'Outside':'Inside'})())}
      ${styles.map(id=>act((id==='classic'?icon('home'):sprite('homes','icon/'+id,32)) + homeName(id), () => set(id),
        'line '+((home.mix[part] || home.mix.style)===id?'trade-picked':''))).join('')}
      <div class="line">${action('Undo', () => {home.mix=home.history.pop();paint()}, !home.history.length)}
      ${act(home.original?'Show preview':'Show original', patch(home,{original:!home.original}))}</div>
      <p>Try every piece here. Only owned styles can be saved in the game.</p>
      ${act('Apply preview', patch(home, {saved:{...home.mix},original:false},'Applied in this mockup only.'), 'primary write')}
      ${link('House skins ›','shop',4)}</div>`
  }
  pages.home = {
    title:'Home', icon:'home', tabs:['Room','Trophies','Guests','Decorate','Visits'],
    render(i,s) {
      if (i === 4 || s.state === 'visitor') return visits(s)
      if (s.state === 'confirm') return `<div class="grid">${house(1,'Inside',home.saved)}
        <div class="card stack"><h3>Build your lodge?</h3><p>Free · 2 trophy spots</p><p>Your lodge opens right away.</p>
        <div class="line">${act('Cancel',()=>state('empty'))}${act('Build lodge',()=>{state('normal');toast('Lodge built.')},'primary write')}</div></div></div>`
      const empty = s.state === 'empty' && !home.plotBuilt
      if (empty) return `<div class="grid"><div class="trade-scene"><svg viewBox="0 0 352 192"><foreignObject width="352" height="192">${sprite('homes','room/0',352)}</foreignObject></svg></div>
        <div class="card stack"><h3>Home plot</h3><p>A place of your own beside the Resting quarters.</p><p>Free · 2 trophy spots</p>
        ${act('Build a lodge',()=>build(1),'primary write')}</div></div>`
      const tier = i===3 ? home.previewTier || home.tier : home.tier
      const mix = i===3 ? (home.original ? {style:'classic'} : home.mix) : home.saved
      const view = i===1 ? 'Inside' : home.view
      return `<div class="grid"><div class="stack">
        <div class="between"><h3>${homeName(mix.style)}</h3><span class="gold">${home.gold} gold</span></div>
        ${house(tier,view,mix,home.placed,'',i===1?spot=>patch(home,{spot})():null)}
        <p>${rooms[tier]} · ${Object.keys(home.placed).filter(k=>+k<=2*tier).length} of ${2*tier} trophy spots</p>
        ${i===1?'':choice(['Outside','Inside'],view,view=>patch(home,{view})())}
        ${i===3?'<p>Preview tier</p>'+choice(rooms.slice(1),rooms[tier],(_,j)=>patch(home,{previewTier:j+1})()):''}
      </div><div class="stack">${[
        () => `<div class="card stack"><h3>${Object.keys(home.placed).length?'Trophies':'No trophies on display yet.'}</h3>
          <p>Choose one of your earned trophies to put on display.</p>${link('Put trophies on display','home',1,'primary')}</div>
          <div class="card stack"><h3>Room</h3><p>${home.open?'Only friends you invite can visit.':'Your home is private.'}</p>
          ${tier<3?act('Preview upgrade',()=>build(tier+1)):'<p>Your home is fully built.</p>'}
          ${link('Decorate','home',3)}${link('House skins ›','shop',4)}</div>`,
        trophyList, () => guests(s), decorate
      ][i]()}</div></div>`
    }
  }

  // Rows transcribed from the local demo bag and all four captured inventory grids, rules v4.
  // name, level, rarity, count, price, NPC, salvage, damage, armor, interval, hands, weight,
  // attributes, PvE element, Arena damage / interval / guard / aim, worn/listed, bound, sale time.
  const rows = {
    gold: [
      ["Sword",1,"common",1,40,10,0,6,0,"1.00 s",1,4,"None","","6","1.025 s","+2.5 armor (half of 5)","+0% to hit","",0,""],
      ["Axe",1,"common",1,40,10,0,8,0,"1.40 s",1,6,"None","25% Frost damage","12","1.55 s","+2.5 armor (half of 5)","+0% to hit","",0,""],
      ["Spear",1,"common",1,40,10,0,7,0,"1.20 s",2,6,"None","25% Storm damage","8","1.30 s","+6 armor (half of 12)","+0.05% to hit","",0,""],
      ["Bow",1,"common",1,40,10,0,6,0,"1.10 s",2,3,"None","25% Ember damage","6","1.00 s","+4 armor (half of 8)","+0.4% to hit","",0,""],
      ["Stamina potion",1,"common",1,20,8,0,0,0,"",0,0,"","","","","","","",0,""],
      ["Health potion",1,"common",1,15,6,0,0,0,"",0,0,"","","","","","","",0,""],
      ["Round shield",1,"common",1,30,7,0,0,3,"",0,5,"None","10% Storm resistance","","","","","",0,""],
      ["Leather hood",1,"common",1,20,5,0,0,1,"",0,1,"None","5% Frost resistance","","","","","",0,""],
      ["Iron helmet",1,"common",1,40,10,0,0,3,"",0,4,"None","10% Ember resistance","","","","","",0,""],
      ["Light armor",1,"common",1,40,10,0,0,2,"",0,3,"None","10% Storm resistance","","","","","",0,""],
      ["Heavy armor",1,"common",1,80,20,0,0,6,"",0,10,"None","15% Frost resistance","","","","","",0,""],
      ["Light boots",1,"common",1,20,5,0,0,1,"",0,1,"None","5% Ember resistance","","","","","",0,""],
      ["Heavy boots",1,"common",1,40,10,0,0,2,"",0,4,"None","5% Storm resistance","","","","","",0,""],
      ["Sword",5,"common",1,120,30,0,9,0,"1.00 s",1,4,"None","","9","0.95 s","+2.5 armor (half of 5)","+0% to hit","",0,""],
      ["Axe",5,"common",1,120,30,0,12,0,"1.40 s",1,6,"None","25% Frost damage","16","1.45 s","+2.5 armor (half of 5)","+2% to hit","",0,""],
      ["Spear",5,"common",1,120,30,0,10.5,0,"1.20 s",2,6,"None","25% Storm damage","16","1.25 s","+3 armor (half of 6)","+0.05% to hit","",0,""],
      ["Bow",5,"common",1,120,30,0,9,0,"1.10 s",2,3,"None","25% Ember damage","13","1.075 s","+3 armor (half of 6)","+0.4% to hit","",0,""],
      ["Round shield",5,"common",1,90,22,0,0,4.5,"",0,5,"None","10% Storm resistance","","","","","",0,""],
      ["Leather hood",5,"common",1,60,15,0,0,1.5,"",0,1,"None","5% Frost resistance","","","","","",0,""],
      ["Iron helmet",5,"common",1,120,30,0,0,4.5,"",0,4,"None","10% Ember resistance","","","","","",0,""],
      ["Light armor",5,"common",1,120,30,0,0,3,"",0,3,"None","10% Storm resistance","","","","","",0,""],
      ["Heavy armor",5,"common",1,240,60,0,0,9,"",0,10,"None","15% Frost resistance","","","","","",0,""],
      ["Light boots",5,"common",1,60,15,0,0,1.5,"",0,1,"None","5% Ember resistance","","","","","",0,""],
      ["Heavy boots",5,"common",1,120,30,0,0,3,"",0,4,"None","5% Storm resistance","","","","","",0,""],
      ["Sword",10,"common",1,240,60,0,12,0,"1.00 s",1,4,"None","","13","1.00 s","+3.75 armor (half of 7.5)","+0% to hit","",0,""],
      ["Axe",10,"common",1,240,60,0,16,0,"1.40 s",1,6,"None","25% Frost damage","19","1.45 s","+3.75 armor (half of 7.5)","+0% to hit","",0,""],
      ["Spear",10,"common",1,240,60,0,14,0,"1.20 s",2,6,"None","25% Storm damage","21","1.475 s","+5 armor (half of 10)","+0.05% to hit","",0,""],
      ["Bow",10,"common",1,240,60,0,12,0,"1.10 s",2,3,"None","25% Ember damage","13","0.975 s","+6.75 armor (half of 13.5)","+0.4% to hit","",0,""],
      ["Round shield",10,"common",1,180,45,0,0,6,"",0,5,"None","10% Storm resistance","","","","","",0,""],
      ["Leather hood",10,"common",1,120,30,0,0,2,"",0,1,"None","5% Frost resistance","","","","","",0,""],
      ["Iron helmet",10,"common",1,240,60,0,0,6,"",0,4,"None","10% Ember resistance","","","","","",0,""],
      ["Light armor",10,"common",1,240,60,0,0,4,"",0,3,"None","10% Storm resistance","","","","","",0,""],
      ["Heavy armor",10,"common",1,480,120,0,0,12,"",0,10,"None","15% Frost resistance","","","","","",0,""],
      ["Light boots",10,"common",1,120,30,0,0,2,"",0,1,"None","5% Ember resistance","","","","","",0,""],
      ["Heavy boots",10,"common",1,240,60,0,0,4,"",0,4,"None","5% Storm resistance","","","","","",0,""],
    ],
    renown: [
      ["Sword",1,"common",1,50,0,0,6,0,"1.00 s",1,4,"None","","6","1.025 s","+2.5 armor (half of 5)","+1.25% to hit","",1,""],
      ["Axe",1,"common",1,50,0,0,8,0,"1.40 s",1,6,"None","","12","1.55 s","+2.5 armor (half of 5)","+1.25% to hit","",1,""],
      ["Spear",1,"common",1,50,0,0,7,0,"1.20 s",2,6,"None","","8","1.30 s","+6 armor (half of 12)","+1.3% to hit","",1,""],
      ["Bow",1,"common",1,50,0,0,6,0,"1.10 s",2,3,"None","","6","1.00 s","+4 armor (half of 8)","+1.65% to hit","",1,""],
      ["Round shield",1,"common",1,40,0,0,0,3,"",0,5,"None","","","","","","",1,""],
      ["Leather hood",1,"common",1,30,0,0,0,1,"",0,1,"None","","","","","","",1,""],
      ["Iron helmet",1,"common",1,30,0,0,0,3,"",0,4,"None","","","","","","",1,""],
      ["Light armor",1,"common",1,50,0,0,0,2,"",0,3,"None","","","","","","",1,""],
      ["Heavy armor",1,"common",1,50,0,0,0,6,"",0,10,"None","","","","","","",1,""],
      ["Light boots",1,"common",1,30,0,0,0,1,"",0,1,"None","","","","","","",1,""],
      ["Heavy boots",1,"common",1,30,0,0,0,2,"",0,4,"None","","","","","","",1,""],
      ["Sword",5,"common",1,100,0,0,9,0,"1.00 s",1,4,"None","","9","0.95 s","+2.5 armor (half of 5)","+1.25% to hit","",1,""],
      ["Axe",5,"common",1,100,0,0,12,0,"1.40 s",1,6,"None","","16","1.45 s","+2.5 armor (half of 5)","+3.25% to hit","",1,""],
      ["Spear",5,"common",1,100,0,0,10.5,0,"1.20 s",2,6,"None","","16","1.25 s","+3 armor (half of 6)","+1.3% to hit","",1,""],
      ["Bow",5,"common",1,100,0,0,9,0,"1.10 s",2,3,"None","","13","1.075 s","+3 armor (half of 6)","+1.65% to hit","",1,""],
      ["Round shield",5,"common",1,80,0,0,0,4.5,"",0,5,"None","","","","","","",1,""],
      ["Leather hood",5,"common",1,60,0,0,0,1.5,"",0,1,"None","","","","","","",1,""],
      ["Iron helmet",5,"common",1,60,0,0,0,4.5,"",0,4,"None","","","","","","",1,""],
      ["Light armor",5,"common",1,100,0,0,0,3,"",0,3,"None","","","","","","",1,""],
      ["Heavy armor",5,"common",1,100,0,0,0,9,"",0,10,"None","","","","","","",1,""],
      ["Light boots",5,"common",1,60,0,0,0,1.5,"",0,1,"None","","","","","","",1,""],
      ["Heavy boots",5,"common",1,60,0,0,0,3,"",0,4,"None","","","","","","",1,""],
      ["Sword",10,"common",1,150,0,0,12,0,"1.00 s",1,4,"None","","13","1.00 s","+3.75 armor (half of 7.5)","+1.25% to hit","",1,""],
      ["Axe",10,"common",1,150,0,0,16,0,"1.40 s",1,6,"None","","19","1.45 s","+3.75 armor (half of 7.5)","+1.25% to hit","",1,""],
      ["Spear",10,"common",1,150,0,0,14,0,"1.20 s",2,6,"None","","21","1.475 s","+5 armor (half of 10)","+1.3% to hit","",1,""],
      ["Bow",10,"common",1,150,0,0,12,0,"1.10 s",2,3,"None","","13","0.975 s","+6.75 armor (half of 13.5)","+1.65% to hit","",1,""],
      ["Round shield",10,"common",1,120,0,0,0,6,"",0,5,"None","","","","","","",1,""],
      ["Leather hood",10,"common",1,90,0,0,0,2,"",0,1,"None","","","","","","",1,""],
      ["Iron helmet",10,"common",1,90,0,0,0,6,"",0,4,"None","","","","","","",1,""],
      ["Light armor",10,"common",1,150,0,0,0,4,"",0,3,"None","","","","","","",1,""],
      ["Heavy armor",10,"common",1,150,0,0,0,12,"",0,10,"None","","","","","","",1,""],
      ["Light boots",10,"common",1,90,0,0,0,2,"",0,1,"None","","","","","","",1,""],
      ["Heavy boots",10,"common",1,90,0,0,0,4,"",0,4,"None","","","","","","",1,""],
      ["Arena banner",1,"common",1,50,0,0,0,0,"",0,0,"","","","","","","",1,""],
    ],
    bag: [
      ["Iron helmet",5,"uncommon",1,0,34,3,0,5.18,"",0,4,"None","10% Ember resistance","","","","","Listed",0,""],
      ["Spear",1,"rare",1,0,13,3,9.1,0,"1.20 s",2,6,"None","25% Storm damage","10.4","1.30 s","+7.8 armor (half of 15.6)","+0.05% to hit","Worn",0,""],
      ["Sword",1,"common",2,0,10,1,6,0,"1.00 s",1,4,"None","","6","1.025 s","+2.5 armor (half of 5)","+0% to hit","",0,""],
      ["Sword",1,"uncommon",1,0,11,2,6.9,0,"1.00 s",1,4,"None","","6.9","1.025 s","+2.88 armor (half of 5.75)","+0% to hit","",0,""],
      ["Sword",5,"common",1,0,30,2,9,0,"1.00 s",1,4,"None","","9","0.95 s","+2.5 armor (half of 5)","+0% to hit","",0,""],
      ["Axe",1,"common",1,0,10,1,8,0,"1.40 s",1,6,"None","25% Frost damage","12","1.55 s","+2.5 armor (half of 5)","+0% to hit","",0,""],
      ["Spear",1,"rare",1,0,13,3,9.1,0,"1.20 s",2,6,"None","25% Storm damage","10.4","1.30 s","+7.8 armor (half of 15.6)","+0.05% to hit","",0,""],
      ["Bow",5,"common",1,0,0,2,9,0,"1.10 s",2,3,"None","","13","1.075 s","+3 armor (half of 6)","+1.65% to hit","",1,""],
      ["Round shield",1,"common",2,0,7,1,0,3,"",0,5,"None","10% Storm resistance","","","","","",0,""],
      ["Leather hood",1,"common",1,0,5,1,0,1,"",0,1,"None","5% Frost resistance","","","","","",0,""],
      ["Iron helmet",1,"uncommon",1,0,11,2,0,3.45,"",0,4,"None","10% Ember resistance","","","","","",0,""],
      ["Light armor",1,"common",2,0,10,1,0,2,"",0,3,"None","10% Storm resistance","","","","","",0,""],
      ["Heavy armor",5,"common",1,0,60,2,0,9,"",0,10,"None","15% Frost resistance","","","","","",0,""],
      ["Light boots",1,"common",3,0,5,1,0,1,"",0,1,"None","5% Ember resistance","","","","","",0,""],
      ["Heavy boots",1,"rare",1,0,13,3,0,2.6,"",0,4,"None","5% Storm resistance","","","","","",0,""],
      ["Stamina potion",1,"common",3,0,8,0,0,0,"",0,0,"","","","","","","",0,""],
      ["Health potion",1,"common",2,0,6,0,0,0,"",0,0,"","","","","","","",0,""],
    ],
    back: [
      ["Sword",5,"rare",1,39,0,0,11.7,0,"1.00 s",1,4,"None","","11.7","0.95 s","+3.25 armor (half of 6.5)","+0% to hit","",0,"today 3:35 AM"],
      ["Iron helmet",5,"uncommon",1,34,0,0,0,5.18,"",0,4,"None","10% Ember resistance","","","","","",0,"today 3:28 AM"],
      ["Round shield",1,"common",1,7,0,0,0,3,"",0,5,"None","10% Storm resistance","","","","","",0,"today 3:16 AM"],
      ["Round shield",1,"common",1,7,0,0,0,3,"",0,5,"None","10% Storm resistance","","","","","",0,"today 3:16 AM"],
      ["Heavy boots",1,"common",1,10,0,0,0,2,"",0,4,"None","5% Storm resistance","","","","","",0,"today 3:04 AM"],
    ],
  }
  const itemIcons = {'Leather hood':'hood','Iron helmet':'helmet','Light armor':'armor-light','Heavy armor':'armor-heavy','Light boots':'boots-light','Heavy boots':'boots-heavy','Round shield':'shield','Arena banner':'arena','Supporter Banner':'supporter-banner','Camp dog':'camp-dog'}
  // Same placeholder bottles as src/game/potion-art.ts.
  function itemPic(name) {
    if (!name.endsWith('potion')) return pic(itemIcons[name] || name.toLowerCase())
    const health = name === 'Health potion'
    const palette = {k:'#24161a', c:'#a0703c', n:'#b9c7d6', l:health?'#d8433a':'#f2b23b', d:health?'#8f2c27':'#c46a1e', w:health?'#fff1ee':'#fff7d6', g:health?'#f08a80':'#ffe3a0'}
    const pixels = ['......kkkk','......kcck','......kcck','.....kkkkkk','......knnk','.....kknnkk','....kllllllk',
      ...(health?['...klgllllllk','...klgllwlllk','...klllwwwllk','...kllllwlllk','...kdlllllldk']:['...klglllwllk','...klgllwwllk','...kllwwwwllk','...klllwwlllk','...kdllwllldk']),
      '...kddllllddk','....kddddddk','.....kkkkkk']
    return '<svg width="32" height="32" viewBox="0 0 16 16" aria-hidden="true">'+pixels.map((row,y)=>[...row].map((key,x)=>key==='.'?'':`<rect x="${x}" y="${y+1}" width="1" height="1" fill="${palette[key]}"/>`).join('')).join('')+'</svg>'
  }

  const stat = (key,value) => `<div class="trade-stat"><span>${key}</span><b>${value}</b></div>`
  const items = rows => rows.map(([name,level,rarity,count,price,sell,yieldValue,damage,armor,interval,hands,weight,attr,element,arena,tempo,guard,aim,status,bound,sold],index)=>({
    index,name,level,rarity,count,price,sell,yieldValue,damage,armor,interval,hands,weight,attr,element,arena,tempo,guard,aim,status,bound,sold,
    kind:damage?'Weapons':name.endsWith('potion')?'Potions':name==='Salvage'?'Materials':'Armor',
    slot:damage?'Weapon':name.endsWith('potion')?'Potion':name==='Round shield'?'Off-hand':name.endsWith('boots')?'Feet':name.endsWith('armor')?'Body':'Head'
  }))
  function stats(a) {
    if (a.kind==='Potions') return a.name==='Health potion'?stat('Restores','40% of health')+stat('Drunk','By itself in a fight'):stat('Restores','+30 stamina')+stat('Limit','2 a game day')
    return `<div>${a.damage ? stat('Damage',a.damage)+stat('Attack interval',a.interval)+stat('Hands',a.hands):stat('Armor',a.armor)}
      ${stat('Weight',a.weight)}${stat('Attribute bonuses',a.attr)}
      ${a.element ? stat('PvE only',a.element):''}</div>
      ${a.arena?`<section class="trade-arena"><h4>In the Arena</h4>${stat('Damage',a.arena)}${stat('Attack interval',a.tempo)}
      ${stat('Guard',a.guard)}${stat('Aim',a.aim)}
      ${details('Details','<p>Used in the Arena and tournaments. A renown weapon aims 1.25% better.</p>')}</section>`:''}`
  }
  const bag = items(rows.bag)
  window.tradeReview = { bag, itemPic, stats }
  const forge = bag.filter(item=>item.damage).flatMap(a=>Array.from({length:a.count},()=>({...a,count:1})))
  const looks = items([['Arena banner'],['Supporter Banner'],['Camp dog']])
  const wallet = {gold:100,renown:25,salvage:0}
  const views = {}
  const getView = key => views[key] ||= {filter:'All',query:'',page:0,currency:'Gold',quantity:1}
  const fresh = {selected:null,page:0,quantity:1,closed:true}
  const setSort = sort => ({sort,descending:['Newest','Sell value','Damage','Armor','Weight'].includes(sort)})
  const goBackShop = () => {
    Object.assign(getView('store'),fresh,{filter:'Buy back'},setSort('Newest'))
    go('inventory',1)
  }

  function inventoryCard(a,v,key,s) {
    if (!a) return '<p>No items to inspect.</p>'
    const {name,level,rarity,price,bound,sell,kind,status,count,slot,yieldValue} = a
    const potion = kind==='Potions'
    const forgeMode = key==='forge', store = key==='store', refund = store && v.filter==='Buy back'
    const q = v.quantity, currency = refund ? 'gold' : v.currency.toLowerCase()
    const available = currency==='gold'?wallet.gold:wallet.renown
    const updated = text => {paint();toast(text)}
    const quantity = max => `<label class="line">${store?'Purchase quantity':'Quantity'} <input class="trade-number" data-trade-field="${key}" type="number" min="1" max="${max}" value="${q}"></label>`
    const header = caption => `<div class="trade-item">${itemPic(name)}<div><h3>${name}</h3><p>${caption}</p></div></div>`
    if (v.filter==='Cosmetics') return `${header(name==='Camp dog'?'Pet':'Banner')}
      <p>No combat bonus · uses no bag slot</p>
      ${act(a.worn?'Take off':'Wear',patch(a,{worn:!a.worn}), 'primary write')}
      ${link('All looks · My gladiator › Cosmetics ›','gladiator',7)}`
    if (name==='Arena banner') return `${header('Sold by the Armorer')}<p>Cosmetic · Account-bound · Shown on your profile card · No inventory slot or combat bonus</p>
      ${stat('Price','50 renown')}<p class="good">✓ Owned</p>`
    if (name==='Salvage') return `${header(wallet.salvage+' owned')}<p>Salvage upgrades weapons at the Forge.</p>${link('Open the Forge ›','inventory',2,'primary')}`
    const lead = header((potion?'Potion':'Level '+level+' · '+rarity)+' · '+(bound?'Account-bound':'Tradable'))
    if (forgeMode) {
      const rank = a.rank || 0, cost = [2,4,6][rank]
      const have = s.state === 'overflow' ? 12 : wallet.salvage
      const current = +(a.damage+rank).toFixed(2)
      return lead + `<div>${stat('Damage',rank===3?current:current+' → '+ +(current+1).toFixed(2)+' ▲ 1')}
        ${stat('Attack interval',a.interval)}${stat('Upgrade',rank===3?'+3 of 3':'+'+rank+' → +'+(rank+1))}</div>
        ${rank===3 ? '<p>Fully upgraded. +3 is the most a weapon gets for now.</p>' :
          `<p>${cost} salvage · you have ${have}</p>
          ${action('Upgrade to +'+(rank+1),()=>{a.rank=rank+1;wallet.salvage=have-cost;updated('Upgraded to '+name+' +'+a.rank)},have<cost,'primary write')}
          ${have<cost?'<p>You need '+cost+' salvage and have '+have+'. Salvage unused gear in your Inventory.</p>'+link('Go to Inventory ›','inventory'): '<p>'+(have-cost)+' salvage left after this.</p>'}`}
        ${details('Details','<p>An upgrade stays with the weapon when you wear, sell or list it. A worn weapon fights with it from your next fight.</p>')}`
    }
    if (refund) return lead+stats(a)+`<p>Sold for ${price} gold · ${a.sold}</p><p>Available until the next game day (in 3 h 20 min).</p>
      ${action('Buy back for '+price+' gold',()=>{wallet.gold-=price;rows.back.splice(a.index,1);bag.push({...a,id:undefined,index:bag.length,price:0,sell:price});updated(name+' returned to Inventory.')},price>wallet.gold,'primary write')}
      <p>Same price you were paid. It comes back with its level, rarity and stats.</p>`
    const resale = sell ? 'NPC sell value: '+sell+' gold each' : 'Account-bound · Cannot sell'
    if (store) {
      const total = price*q, full = !potion && q>38
      return lead+stats(a)+`<p>${slot} · sold by the ${potion?'Healer':a.damage?'Weaponsmith':'Armorer'}</p>
        ${stat(price+' '+currency+' each',total+' total')}<p>${resale}</p>
        ${quantity(potion ? 99 : 60)}
        ${level>1?'<p>Requires level '+level+'</p>':''}
        ${total>available?'<p>Not enough available '+currency+'</p>':''}
        ${full?'<p>Inventory full for this purchase. Clear enough slots first.</p>':''}
        ${act('Buy '+name,()=>toast('Buying is unavailable in this preview.'),'primary write')}`
    }
    const queued = v.queue?.[slot]===a
    const held = !!status || queued
    const change = () => {
      v.queue ||= {}
      if (queued) delete v.queue[slot]
      else v.queue[slot]=a
      updated(queued?'Swap undone.':name+' will be worn from the next slot.')
    }
    const remove = (n,text) => {a.count-=n;Object.assign(v,fresh);updated(text)}
    const discardCount = potion?q:1
    const discard = () => confirm('Confirm discard', '<p>Discard '+discardCount+' × '+name+'? This gives no gold or renown.</p>',
      'Confirm discard',()=>remove(discardCount,'Discarded '+name+'.'),'Keep item')
    const salvage = () => confirm('Salvage '+(q>1?q+' × ':'the ')+name+'?',
      '<p>You get '+q*yieldValue+' salvage (level '+level+'). Salvage cannot be undone or bought back.</p>',
      'Salvage for '+q*yieldValue,()=>{wallet.salvage+=q*yieldValue;remove(q,'Salvaged '+name+' · +'+q*yieldValue+' salvage.')}, q>1?'Keep items':'Keep item')
    const sale = () => {
      wallet.gold+=q*sell
      if (!potion) {
        for (let i=0;i<q;i++) rows.back.unshift([name,level,rarity,1,sell,0,yieldValue,a.damage,a.armor,a.interval,a.hands,a.weight,a.attr,a.element,a.arena,a.tempo,a.guard,a.aim,'',0,'just now'])
        rows.back.length=Math.min(rows.back.length,10)
        v.sold = true
      }
      remove(q,'Sold '+q+' × '+name+' for '+q*sell+' gold.')
    }
    return lead+stats(a)+`<p>${count} owned · ${queued?'Wears from next slot':status==='Listed'?'Listed for sale':status==='Worn'?'Wearing':'Available'}</p>
      ${potion ? (name==='Stamina potion'?
        '<p>Stamina 104 / 104 · 0 of 2 drunk this game day</p><button disabled>Drink · +30 stamina</button><p>Your stamina is full.</p>' :
        '<p>Your gladiator drinks one by itself when its health falls below 40%. At most one a fight.</p>'+link('Change it in the battle plan ›','gladiator',6)) :
        action(queued?'Undo':status==='Worn'?'Wearing':'Wear',change,!!status || level>1,'primary write')}
      ${level>1?'<p>Needs level '+level+'</p>':''}
      ${held && status!=='Listed'?'<p>Change gear first to sell, discard or salvage it.</p>':''}
      ${more(`<div class="stack"><p>${resale}</p>
        ${count>1?'<div class="line">'+quantity(count)+act('Max',patch(v,{quantity:count}))+'</div>':''}
        ${action('Sell '+(q>1?q+' × ':'')+name+(sell?' · '+q*sell+' gold':''),sale,held||!sell,'write')}
        ${yieldValue?action('Salvage for '+q*yieldValue,salvage,held,'write'):''}
        ${action('Discard',discard,held,'danger write')}</div>`)}`
  }

  function goods(index,s) {
    const key = ['bag','store','forge'][index], v=getView(key)
    const forgeMode=index===2, store=index===1, refund=v.filter==='Buy back', look=v.filter==='Cosmetics'
    if (!v.sort) Object.assign(v,setSort(store?'Level':'Newest'))
    const currencies = ['Gold','Renown']
    const filters = store?['All','Weapons','Armor','Potions','Buy back']:['All','Weapons','Armor','Materials','Potions','Cosmetics']
    const sorts = [...(store&&!refund?[]:['Newest']),'Level',...(store?['Price']:[]),'Name','Damage','Armor','Weight',...(store?[]:['Sell value'])]
    const filter = name => patch(v,{...fresh, filter:name,...(name==='Potions'?{currency:'Gold'}:{}),
      ...(name==='Buy back'?setSort('Newest'):refund?setSort('Level'):{})})()
    const setCurrency = value => {
      const last = chosen
      Object.assign(v,fresh,{currency:value})
      if (last) v.selected = items(rows[value.toLowerCase()]).find(a=>a.name===last.name&&a.level===last.level)?.index
      paint()
    }
    const empty = s.state==='empty'
    const stock = store ? items(refund?rows.back:rows[v.currency.toLowerCase()]) : forgeMode?forge:look?looks:
      wallet.salvage ? [...bag,...items([['Salvage',1,'common',wallet.salvage]]).map(a=>({...a,index:bag.length}))] : bag
    const filtered = (empty?[]:stock).filter(a=>(look || a.count>0) && (look || refund || v.filter==='All' || a.kind===v.filter) &&
      a.name.toLowerCase().includes(v.query.trim().toLowerCase()))
    const sortBy = v.sort === 'Sell value' ? 'sell' : v.sort.toLowerCase()
    if (!look && !forgeMode) filtered.sort((a,b)=>(v.descending?-1:1)*
      (sortBy==='newest'?stock.indexOf(b)-stock.indexOf(a):sortBy==='name'?a.name.localeCompare(b.name):a[sortBy]-b[sortBy]))
    const limit = s.state==='overflow'||prefs.lists==='pages'?6:36
    const count = Math.max(1,Math.ceil(filtered.length/limit))
    v.page=Math.min(v.page,count-1)
    const shown=filtered.slice(v.page*limit,(v.page+1)*limit)
    const chosen = shown.find(a=>a.index===v.selected) || shown[0]
    const controls = forgeMode ? `<div class="card stack"><h3>Salvage ${s.state==='overflow'?12:wallet.salvage}</h3>
      <p>The Weaponsmith runs the forge. Upgrade a weapon with salvage. Each upgrade adds damage, up to +3.</p></div>` :
      `<div class="line"><input type="search" class="trade-filter" data-trade-find="${key}" value="${esc(v.query)}" aria-label="Search by name" placeholder="Search by name">
        ${v.query?act('Clear search',patch(v,{...fresh,query:''})):''}
        ${look?'':`<label>Sort <select data-trade-sort="${key}">${sorts.map(sort=>'<option'+(sort===v.sort?' selected':'')+'>'+sort+'</option>').join('')}</select></label>
        ${act(v.descending?'↓':'↑',patch(v,{...fresh,descending:!v.descending})).replace('<button','<button aria-label="Reverse sort order"')}`}</div>
        ${choice(filters,v.filter,filter)}
        ${store&&!refund&&v.filter!=='Potions'?choice(currencies,v.currency,setCurrency):''}`
    const heading = !index ? `<div class="between"><strong>${empty?0:bag.reduce((sum,a)=>sum+(a.kind==='Potions'?+!!a.count:a.count),0)+Number(!!wallet.salvage)} / 60 slots</strong>
      ${link('More bag slots ›','shop',5)}</div>` : ''
    const balance = `<div class="line">${pic('money',18)} Available gold ${wallet.gold} ${pic('renown',18)} Available renown ${wallet.renown}</div>`
    const cells = shown.map((a,n)=>{
      const price = a.price? ' · '+a.price:''
      const badge = v.queue?.[a.slot]===a?'Next':a.status
      const mark = look?a.name:(a.kind==='Potions'||a.name==='Arena banner'?'':'L'+a.level)+(a.count>1?' ×'+a.count:'')+price+(badge?' '+badge:'')
      const label = a.name + (look?'':', level '+a.level+', '+a.rarity+', '+mark)
      const pick=()=>{
        patch(v,{selected:a.index,closed:false,quantity:1})()
        if (matchMedia('(max-width:650px)').matches) document.querySelector('.trade-detail')?.scrollIntoView({block:'start'})
        else document.querySelectorAll('.trade-cell')[n]?.focus({preventScroll:true})
      }
      return act(itemPic(a.name)+(look?'':'<small>'+mark.replace(/^ · /,'')+'</small>'),pick,'trade-cell'+(chosen===a?' trade-picked':''))
        .replace('<button',`<button data-rarity="${a.rarity}" aria-pressed="${chosen===a}" aria-label="${label}" title="${label}"`)
    }).join('')
    const pager=count<2?'':`<div class="line">${action('Back',patch(v,{...fresh,page:v.page-1}),!v.page)}
      <span>Page ${v.page+1} of ${count}</span>${action('Next',patch(v,{...fresh,page:v.page+1}),v.page+1>=count)}</div>`
    const worn = ['Weapon','Off-hand','Head','Body','Feet'].map((slot,j) => {
      const next=v.queue?.[slot]
      const suppressed = j===1 && v.queue?.Weapon?.hands===2
      return stat(slot,(j||empty?'Empty':'Spear · Level 1 · rare')+(suppressed?' · Next: Empty':next?' · Next: '+next.name:''))
    }).join('')
    const card = chosen && (!v.closed || !matchMedia('(max-width:650px)').matches) ?
      `<div class="trade-detail card stack">${act('Close item card ×',()=>{patch(v,{closed:true})();document.querySelector('.trade-picked.trade-cell')?.focus()},'trade-compact')}
      ${inventoryCard(chosen,v,key,s)}</div>`: ''
    return `<div class="trade-shop stack">${heading}${forgeMode?'':balance}
      <div class="grid"><div class="stack">${controls}
      ${cells?'<div class="trade-grid">'+cells+'</div>':`<p>${forgeMode?'No weapons in your Inventory.':refund?'No sales to buy back today.':'No matching items.'}</p>
      ${forgeMode?link('Go to Inventory ›','inventory'):act('Clear search',patch(v,{...fresh,query:'',filter:'All'}))}`}
      ${pager}
      ${look?link('More looks in the shop ›','shop'):''}
      <p>${filtered.length} ${forgeMode?'weapons · upgrades stay with the weapon':store?'items':'tiles · each item still uses a slot'}</p>
      ${v.sold?act('Open Buy back',goBackShop):''}
      ${store?details('Details','<p>L = level needed. Common equipment shows its NPC sell value for comparison. Buy back covers your last 10 gear sales this game day.</p>'):''}
      </div>${card}</div>
      ${!index?details('Wearing now',worn+(Object.keys(v.queue||{}).length?'<p>Gear changes start at the next slot.</p>'+act('Cancel changes',patch(v,{queue:{}}),'write'):'')+
        '<p>Equipped and reserved items count toward capacity. Discarding gives no currency and never lowers historical gear strength.</p>'):''}
    </div>`
  }

  document.addEventListener('input',event=>{
    const {tradeFind:key,tradeField:quantity,tradeSort:sort}=event.target.dataset
    if (key) {
      const pos=event.target.selectionStart
      patch(getView(key),{...fresh,query:event.target.value})()
      const field=document.querySelector('[data-trade-find]')
      field?.focus({preventScroll:true})
      field?.setSelectionRange(pos,pos)
    }
    if (quantity && event.target.validity.valid && event.target.value) {
      patch(getView(quantity),{quantity:+event.target.value})()
      const field=document.querySelector('[data-trade-field]')
      if (field?.closest('details')) field.closest('details').open=true
      field?.focus({preventScroll:true})
    }
    if (sort) {
      patch(getView(sort),{...fresh,...setSort(event.target.value)})()
      document.querySelector('[data-trade-sort]')?.focus({preventScroll:true})
    }
  })
  document.addEventListener('keydown',event=>{
    if (!event.target.matches('.trade-cell')) return
    const cells=[...document.querySelectorAll('.trade-cell')]
    const cols=cells.filter(cell=>cell.offsetTop===cells[0].offsetTop).length
    const shift={ArrowLeft:-1,ArrowRight:1,ArrowDown:cols,ArrowUp:-cols}[event.key]
    if(shift) { event.preventDefault();event.stopPropagation();cells[cells.indexOf(event.target)+shift]?.click() }
  },true)

  // Cosmetic studies from 15 Dec stay local and open with a way back to this shop.
  const fitting = (label='Fitting room') => act(label, () => {
    const studio = document.createElement('dialog')
    studio.className='trade-studio'
    studio.innerHTML='<button>‹ Back to the shop</button><iframe title="Skins and dyes · Fitting room" src="../2026-12-15-skins-and-dyes.html"></iframe>'
    document.body.appendChild(studio)
    studio.querySelector('button').onclick=()=>studio.close()
    studio.addEventListener('close',()=>studio.remove(),{once:true})
    studio.showModal()
  })
  const paid = (name, price, s) => {
    const button = () => confirm('Buy '+name,`<p>$${price}, one time. It stays with your account.</p>
      <p>You pay on PayPal’s own page. A card works without a PayPal account. When you are done, PayPal brings you back here.</p>`,
      'Continue to PayPal', () => {
        s.pending=name
        paint()
        toast('Paying is unavailable in this preview.')
      })
    return s.pending===name?
      '<p>PayPal is still checking this payment.</p>'+act('Check status',()=>modal('Payment status',
        '<div class="stack"><p>Payment test only. No charge was made.</p>'+act('Try again',button,'write')+act('Cancel payment',patch(s,{pending:null},'Nothing was charged.'),'write')+link('Messages','messages')+'</div>')):
      act('Buy for $'+price,button,'primary write')
  }
  const renown = (name, price, s) => {
    const balance = s.state==='overflow'?325:25
    return action('Buy for '+price+' renown',() => confirm('Buy '+name,'<p>'+price+' renown from your available renown ('+balance+').</p>',
      'Buy for '+price+' renown',()=>toast('Purchases are unavailable in this preview.')), balance<price, 'write')+
      (balance<price?'<p>Not enough available renown ('+balance+')</p>':'')
  }
  const costume = name => {
    const id=name.toLowerCase().replaceAll(' ','-')
    const layers=['body-female','skin-'+id+'-female',...(id==='yule-night-watch'?[]:['hair']),
      ...(['saturnalia-reveler','yule-night-watch'].includes(id)?['skin-'+id+'-head']:[])]
    return '<div class="trade-art">'+layers.map(layer=>sprite('gladiators',layer+'/idle/se/0',114)).join('')+'</div>'
  }
  const trySkin = (name, s, owned) => {
    const buy=owned ? link('View in Cosmetics','gladiator',7):paid(name,'2.99',s)
    const description=name==='Threadstep Ninja'?'A slate wrap suit with a teal knot at the shoulder.':'Full-body skin · Looks only. No combat bonuses.'
    return `<div class="card stack">${costume(name)}<h3>${name}</h3>
      <div class="line">${buy}${act('Preview',()=>modal(name,'<div class="stack">'+costume(name)+'<p>'+description+'</p>'+buy+act('Close',closeModal)+'</div>'))}</div></div>`
  }
  function banner(s, owned) {
    return `<section class="card trade-hero stack"><div class="trade-item">${pic('supporter-banner',76)}
      <div class="stack"><span class="gold">Support the game</span><h3>Supporter Banner</h3>
      <p>Shows on your gladiator card and Showoff card. A thank-you for supporting the game. No combat bonus.</p>
      <strong>$2.99 · one time</strong></div></div>
      <div class="line">${owned?'<button disabled>✓ Owned</button>'+link('Choose it in My gladiator ›','gladiator',7):paid('Supporter Banner','2.99',s)}</div></section>`
  }
  function featured(s, embedded) {
    const holiday = ['Saturnalia Reveler','Frostbell Legionary','Yule Night Watch']
    return (s.state==='visitor' ? '<p>Sign in to buy limited-time items.</p>'+link('Sign in with Google','account') : banner(s,embedded)) + (s.state==='empty'?'':`
      <div class="between"><h3>Collections</h3>${fitting()}</div>
      <div class="trade-shelf">${styles.slice(1).map((id,j)=>act(house(1,'Outside',{style:id})+homeName(id),()=>{shopLook.id=id;go('shop',4)},'stack')).join('')}</div>
      ${s.state==='overflow'||s.state==='visitor'?`<div class="between"><h3>Limited time</h3><span class="gold">13 days left</span></div>
      <div class="card stack"><div class="line">${pic('christmas-deer',48)}<h3>Winter pass</h3></div>
        <div class="line">${paid('Winter pass','4.99',s)}${link('See the Winter pass','pass')}</div></div>
      <div class="between"><h3>Christmas</h3>${link('Open event','messages')}</div>
      <p>December only · back next December</p><div class="trade-shelf">${holiday.map(name=>trySkin(name,s,false)).join('')}</div>`:''}`)
  }
  const shopLook = {id:'firebird', tier:1, view:'Outside', part:'Weapon skins', pet:'Camp dog'}
  function shopHome(s) {
    const {id,view,tier,upgrades}=shopLook
    const preview = (id,tier) => {
      home.mix={style:id}
      home.previewTier=tier
      home.history=[]
      home.original=false
      home.view=view
      go('home',3)
    }
    return `<div class="between">${choice(['Outside','Inside'],view,view=>patch(shopLook,{view})())}
      ${act(upgrades?'House skins':'Upgrades',patch(shopLook,{upgrades:!upgrades}))}</div>
      ${upgrades?rooms.slice(1).map((room,j)=>`<h3>${room} · ${2*j+2} spots · ${j?costs[j+1]+' gold':'Free'}</h3>
        <div class="trade-shelf">${styles.slice(1).map(id=>act(house(j+1,view,{style:id})+homeName(id),()=>preview(id,j+1),'stack')).join('')}</div>`).join(''):`
      <div class="grid"><div class="stack">${house(tier,view,{style:id})}
        ${choice(rooms.slice(1),rooms[tier],(_,j)=>patch(shopLook,{tier:j+1})())}</div>
      <div class="stack">${styles.slice(1).map(style=>act(sprite('homes','icon/'+style,32)+homeName(style),patch(shopLook,{id:style}),style===id?'trade-picked line':'line')).join('')}
        <p>One style includes every piece for all three tiers. Room upgrades are separate.</p>
        <div class="line">${paid(homeName(id),'4.99',s)}${act('Try in Decorate',()=>preview(id,tier))}</div>
      </div></div>`}`
  }
  function colors(s) {
    const {part}=shopLook
    const names=[['Sunflare','Firewing','Phoenix Pike','Ember Arc'],['Ice Shard','Frostbite','Prism Lance','Northlight'],['Briar Blade','Oakheart','Thornspire','Ivy Arc']]
    const dyes='Bronze Silver White Black Blue Platinum Gold Crimson Jade Violet Emerald'.split(' ')
    const packs=[['Metals','Bronze, Silver, Gold'],['Royal','Platinum, Crimson, Violet'],['Nature','Jade, Emerald, Blue'],['Night and day','Black, White, Silver']]
    const skins=part==='Weapon skins', pack=part==='Packs'
    const list=skins?styles.slice(1).flatMap((id,i)=>['Sword','Axe','Spear','Bow'].map((kind,j)=>['skin-'+id+'-'+kind.toLowerCase(),names[i][j],titleCase(id)+' · '+kind])):
      pack?packs.map(([name,copy])=>['dye-pack-'+name.toLowerCase().replaceAll(' ','-'),name,copy]):
      dyes.map(name=>['dye-'+name.toLowerCase(),name,part+' · 30 days'])
    return `<div class="between"><h3>Collections</h3>${fitting()}</div>
      ${choice(['Weapon skins','Armor dyes','Weapon dyes','Packs'],part,part=>patch(shopLook,{part})())}
      <p>${skins?'Permanent · for the matching weapon type.':'Each dye lasts 30 days from use. The same color adds another 30 days.'}</p>
      <div class="trade-shelf">${list.map(([id,name,copy])=>`<div class="card stack">
        <div class="trade-item">${pic(id,36)}<div><strong>${name}</strong><p>${copy}</p></div></div>
        ${paid(name,skins?'2.49':pack?'1.99':'0.99',s)}
        ${skins?fitting('Try this look'):pack?'':renown(name,200,s)}</div>`).join('')}</div>`
  }
  function pets(s) {
    const pets=['Camp dog','Ember hound','Christmas deer']
    const values=['Pearl Ink Honey Lagoon Amethyst','Glacier Moss Plum Ink Maple','Pearl Pine Chestnut Azure Amethyst']
    const pet=shopLook.pet
    return `<p>Pets follow your gladiator around the camp. Looks only, no combat bonus.</p>
      <div class="card stack"><div class="trade-item">${pic('camp-dog',64)}<div><h3>Camp dog</h3><p>Follows your gladiator around the camp and sits beside it on your Showoff card. No combat bonus.</p></div></div>
      <div class="line"><strong>$3.99 · one time</strong>${s.state==='empty'?paid('Camp dog','3.99',s):'<button disabled>✓ Owned</button>'+link('Choose it in My gladiator ›','gladiator',7)}</div></div>
      ${s.state==='overflow'?'<div class="card line">'+pic('christmas-deer',40)+'Christmas deer · 25 claimed days'+link('See the Winter pass','pass')+'</div>':''}
      <div class="between"><h3>Permanent coats</h3>${fitting()}</div>
      <p>The pet is acquired separately.</p>
      ${choice(pets,pet,pet=>patch(shopLook,{pet})())}
      <div class="trade-shelf">${values[pets.indexOf(pet)].split(' ').map(name=>`
        <div class="card stack"><div class="line">${pic(('coat-'+pet+'-'+name).toLowerCase().replaceAll(' ','-'),42)}<h3>${name}</h3></div>
        ${paid(pet+' · '+name,'1.99',s)}</div>`).join('')}</div>`
  }
  const shopTabs=['Featured','Skins','Pets','Cosmetics','Home','Bag slots','Redeem a code']
  function shop(i,s,embedded=false) {
    if (s.state==='confirm') return `<div class="card stack"><h3>Buy Supporter Banner</h3><p>$2.99, one time. It stays with your account.</p>
      <p>You pay on PayPal’s own page. A card works without a PayPal account.</p>
      <div class="line">${act('Cancel',()=>state('normal'))}${act('Continue to PayPal',()=>{s.pending='Supporter Banner';state('normal');toast('Paying is unavailable in this preview.')},'primary write')}</div></div>`
    const tab = [
      ()=>featured(s,embedded),
      ()=>`<p>Looks only. No combat bonuses.</p>${s.state==='empty'?'':colors(s)+'<h3>All year</h3><div class="trade-shelf">'+['Ashroad Ronin','Threadstep Ninja','Bellgrove Guardian','Copper Lantern'].map((name,i)=>trySkin(name,s,i===0)).join('')+'</div>'}`,
      ()=>pets(s),
      ()=>'<p>Banners show on your gladiator card and Showoff card.</p>'+banner(s,true)+colors(s),
      ()=>shopHome(s),
      ()=>`<div class="card stack"><div class="line">${icon('inventory',50)}<h3>+10 bag slots</h3></div>
        <p>Convenience · Account-bound</p><p>Your bag grows from 60 to 70 slots. Up to 3 times (90 slots). No combat bonus.</p>
        <strong>$1.99 or 300 renown</strong><p>Available renown ${s.state==='overflow'?325:25}</p>
        <div class="line">${paid('+10 bag slots','1.99',s)}${renown('+10 bag slots',300,s)}</div></div>`,
      ()=>`<div class="card stack"><h3>Redeem a code</h3><label>Coupon code <input id="trade-code" placeholder="For example CAMP-2026-GIFT" autocomplete="off"></label>
        ${act('Redeem',()=>{
          const value=document.querySelector('#trade-code').value.trim()
          if (value==='CAMP-2026-GIFT') modal('Coupon redeemed','<p>Supporter Banner</p>'+link('Choose it in My gladiator ›','gladiator',7))
          else {document.querySelector('#trade-reply').textContent=value?'That code is not valid. Check it and try again.':'Enter a coupon code.'}
        },'primary write')}
        <p id="trade-reply" role="status"></p><p>Codes come from giveaways and gifts. Each code works once per account.</p></div>`
    ]
    return `<div class="stack trade-shop">${tab[i]()}${details('About paying','<p>Paid through PayPal. A card works without a PayPal account. Prices are in US dollars. Paid items stay with your account and cannot be traded.</p>'+link('Send feedback in Messages','messages'))}
      ${embedded?'':link('‹ Inventory and shops','inventory')}</div>`
  }
  pages.shop={title:'Supporter shop',icon:'shop',tabs:shopTabs,render:shop}
  pages.inventory={title:'Inventory and shops',icon:'inventory',tabs:['Inventory','Shops','Forge','Supporter shop'],
    render(i,s) {
      if (s.state==='confirm' && i!==3) return `<div class="card stack"><div class="line">${pic('sword',36)}<h3>Salvage 2 × Sword?</h3></div>
        <p>You get 2 salvage (level 1, 1 each). They are gone for good. Salvage cannot be undone or bought back.</p>
        <div class="line">${act('Keep items',()=>state('normal'))}${act('Salvage for 2',()=>{state('normal');toast('Salvage preview only.')},'primary write')}</div></div>`
      if (i!==3) return goods(i,s)
      return '<div class="stack">'+choice(shopTabs,'Featured',(_,j)=>go('shop',j))+shop(0,s,true)+'</div>'
    }}
})()

