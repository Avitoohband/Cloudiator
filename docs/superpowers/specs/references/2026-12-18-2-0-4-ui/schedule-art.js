;(()=> {
  // This local subset lets the review run from file:// without fetching atlas JSON.
  const sheets={"camp-props":["camp/props.b2b178ef35.png",{"log-seat":[482,0,28,22],
    "campfire":[588,0,31,26],
    "torch":[687,0,15,48],
    "dummy":[738,0,26,48],
    "weight-rack":[766,0,61,50],
    "weapon-rack":[829,0,28,44],
    "barrel":[1239,0,19,28],
    "tree-oak":[1820,0,46,86],
    "tree-pine":[1926,0,41,77],
    "bush":[1969,0,24,17],
    "rock-large":[26,151,40,22]}],
    "woodland":["expeditions/woodland.12029727ad.png",{"tree-oak":[396,68,52,85],
    "tree-pine":[552,68,41,77],
    "bush":[638,68,26,17],
    "mushrooms":[726,68,22,21],
    "rock-large":[774,68,33,22],
    "campfire":[956,68,31,26]}],
    "outpost":["expeditions/outpost.77e64f01c5.png",{"ruin-wall-x":[396,68,48,58],
    "pillar":[596,68,22,61],
    "rubble":[644,68,31,24],
    "barrel":[753,68,19,28],
    "raider-tent":[774,68,118,71],
    "torn-banner":[0,141,22,56],
    "bush":[82,141,24,20],
    "campfire":[108,141,31,26]}],
    "mountain":["expeditions/mountain.d337f3b454.png",{"pine-snow":[396,68,41,77],
    "spire":[482,68,36,55],
    "crystal":[651,68,25,29],
    "bones":[678,68,21,22],
    "campfire":[855,68,31,26]}],
    "slatewater-ford":["expeditions/slatewater-ford.7e19b04aea.png",{"campfire":[912,136,31,26],
    "ford-reeds":[0,209,40,39],
    "ford-willow":[42,209,71,73],
    "ford-stones":[115,209,43,27],
    "ford-post":[160,209,31,48]}],
    "cinderstep-pass":["expeditions/cinderstep-pass.d13bb58308.png",{"campfire":[912,136,31,26],
    "cinder-crag":[0,209,43,58],
    "cinder-vent":[45,209,49,43],
    "cinder-cairn":[96,209,46,46]}],
    "stormglass-ridge":["expeditions/stormglass-ridge.0a6c9e73c3.png",{"campfire":[912,136,31,26],
    "ridge-shards":[0,209,38,56],
    "ridge-scarp":[40,209,64,58],
    "ridge-marker":[106,209,40,59]}],
    "sunbreak-summit":["expeditions/sunbreak-summit.a6cfaf0eb3.png",{"campfire":[912,136,31,26],
    "summit-arch":[0,209,88,93],
    "summit-spire":[90,209,44,69],
    "summit-terrace":[136,209,59,52]}],
    "siltgate-cistern":["expeditions/siltgate-cistern.5fb4cdad47.png",{"campfire":[516,68,31,26],
    "cistern-quay":[615,68,91,63],
    "cistern-sluice":[801,68,90,91],
    "cistern-column":[893,68,51,70]}],
    "ashvault-foundry":["expeditions/ashvault-foundry.83bc4927e2.png",{"campfire":[516,68,31,26],
    "foundry-oven":[795,68,61,95],
    "foundry-conduit":[858,68,80,46],
    "foundry-anvil":[940,68,50,43]}],
    "skychain-bastion":["expeditions/skychain-bastion.4fb9274f90.png",{"campfire":[516,68,31,26],
    "sky-tower":[791,68,63,99],
    "sky-chain":[856,68,83,73],
    "sky-banner":[941,68,47,70]}],
    "deep":["expeditions/deep.868768f7b3.png",{"campfire":[714,306,31,26],
    "deep-pillar":[813,306,27,43],
    "deep-lantern":[928,306,12,27],
    "deep-echo-crystal":[45,379,38,52],
    "deep-vault-arch":[85,379,88,94]}],
    ...scheduleRaids.sheets}
  const images={}
  function get(file){
    if(!images[file]){
      const img=new Image()
      img.src='../../../../../public/assets/'+file
      images[file]=img
    }
    return images[file]
  }
  // Props sit in the middle distance. x = centre, y = base, h = painted height.
  const scenery={
    training:[['weight-rack',25,76,46],['dummy',152,88,69],['weapon-rack',203,72,46]],
    rest:[['torch',12,72,44],['torch',204,72,44],['log-seat',87,91,28],['campfire',139,93,41]],
    woodland:[['tree-oak',15,83,103],['tree-pine',200,80,93],['bush',39,90,24],['mushrooms',194,101,23]],
    outpost:[['pillar',13,78,79],['raider-tent',183,72,54],['torn-banner',200,79,66],['rubble',19,97,26]],
    mountain:[['pine-snow',14,79,92],['spire',205,84,70],['crystal',26,98,33]],
    'slatewater-ford':[['ford-willow',19,77,89],['ford-post',193,73,54],['ford-stones',187,95,31],['ford-reeds',9,101,43]],
    'cinderstep-pass':[['cinder-crag',18,73,78],['cinder-vent',189,72,59],['cinder-cairn',208,103,53]],
    'stormglass-ridge':[['ridge-scarp',18,73,73],['ridge-marker',187,72,65],['ridge-shards',10,103,61]],
    'sunbreak-summit':[['summit-arch',107,73,79],['summit-spire',9,89,93],['summit-terrace',212,86,75]],
    'wolf-den':[['tree-pine',9,84,106],['tree-pine',42,74,91],['tree-oak',205,77,104],['rock-large',20,100,37]],
    'raider-stronghold':[['ruin-wall-x',23,75,75],['torn-banner',22,83,72],['pillar',203,81,94],['barrel',210,102,36]],
    'troll-hall':[['spire',16,89,97],['spire',196,79,81],['bones',31,101,28],['crystal',207,100,39]],
    'siltgate-cistern':[['cistern-sluice',29,80,85],['cistern-column',189,80,79],['cistern-quay',212,104,65]],
    'ashvault-foundry':[['foundry-oven',31,76,85],['foundry-conduit',199,73,51],['foundry-anvil',6,102,55]],
    'skychain-bastion':[['sky-tower',20,83,99],['sky-banner',185,78,78],['sky-chain',221,92,83]],
    deep:[['deep-vault-arch',106,73,87],['deep-pillar',22,82,75],['deep-echo-crystal',202,93,62],['deep-lantern',26,87,38]],
  }
  const maps={training:'camp-props',rest:'camp-props','wolf-den':'woodland','raider-stronghold':'outpost','troll-hall':'mountain',
    aerie:'cinder-aerie',raid:'ironwake-redoubt'}
  const backdrops={training:'fitting-camp',rest:'fitting-hall'}
  const crop=(ctx,img,x,y,w,h,left,top,width,height)=>{
    ctx.drawImage(img,x,y,w,h,Math.round(left),Math.round(top),Math.round(width),Math.round(height))
  }
  const frame=(ctx,img,cols,n,x,y,size)=>crop(ctx,img,(n%cols)*64,Math.floor(n/cols)*64,64,64,x-size/2,y-size*58/64,size,size)
  function shadow(ctx,x,y,r) {
    ctx.fillStyle='#130f215e'
    ctx.fillRect(x-r,y-2,2*r,5)
    ctx.fillRect(x-r+6,y-4,2*r-12,9)
  }
  function human(ctx,img,x,y,pose,size,reverse=false) {
    ctx.save()
    ctx.translate(x,y)
    if(reverse)ctx.scale(-1,1)
    shadow(ctx,0,0,18)
    const layers=pose===608||pose===418?[0,2,4,9,18]:
      reverse?[1,3,5,7,9,14,17]:
      pose===1026?[1,3,6,7,9,16]:
      pose===950?[0,2,8,9,11,12,15]:
      pose===855?[0,2,4,7,9,14]:
      [0,2,8,9,11,12,13,17]
    for(const part of layers) frame(ctx,img,48,pose+part,0,0,size)
    ctx.restore()
  }
  function glow(ctx,x,y,r,color){
    const g=ctx.createRadialGradient(x,y,0,x,y,r)
    g.addColorStop(0,color);g.addColorStop(1,'transparent');ctx.fillStyle=g;ctx.fillRect(0,0,216,106)
  }
  async function draw(canvas){
    const {site:id,foe}=canvas.dataset
    const portrait=!id, map=maps[id]||id, set=sheets[map]
    const card=scheduleRaids.cards[map], head=scheduleRaids.foes[foe]?.portrait
    const [raidFile,raidFrames]=sheets['raid-art']
    const raid=(card||head)&&get(raidFile)
    const back=!portrait&&!card&&get(atlases.closeups.image)
    const hero=!portrait&&get(atlases.gladiators.image)
    const monsters=!raid&&get('actors/creatures.c06c945042.png')
    const props=set&&get(set[0])
    await Promise.all([back,hero,monsters,props,raid].filter(Boolean).map(img=>img.decode()))
    const ctx=canvas.getContext('2d')
    ctx.imageSmoothingEnabled=false
    if(portrait){
      if(head)crop(ctx,raid,...raidFrames[head],0,0,64,64)
      else frame(ctx,monsters,24,+foe*29,32,60,74)
      canvas.dataset.ready='true'
      return
    }
    if(card){
      const sky=raidFrames[card.sky]
      crop(ctx,raid,...sky,0,0,sky[2],sky[3])
      for(const [key,x,y,w,h] of card.layers)crop(ctx,props,...set[1][key],x,y,w,h)
    }else{
      const {x,y,w,h}=atlasFrames.closeups[backdrops[id]||map].frame
      const width=Math.min(w,256)
      crop(ctx,back,x+(w-width)/2,y,width,h,0,0,216,106)
    }
    const tint={'wolf-den':'#09204e94','raider-stronghold':'#6731478c','troll-hall':'#20284d90',
      'sunbreak-summit':'#fbac4124','skychain-bastion':'#23425f59','stormglass-ridge':'#22597d3d'}[id]
    if(tint){ctx.fillStyle=tint;ctx.fillRect(0,0,216,106)}
    for(const [key,x,y,h] of scenery[id]||[]){
      const rect=set[1][key],w=h*rect[2]/rect[3]
      crop(ctx,props,...rect,x-w/2,y-h,w,h)
    }
    const camp=id==='rest'||id==='training'
    const boss=canvas.dataset.boss==='true'
    if(id==='rest'||map==='ashvault-foundry'||map==='cinderstep-pass')glow(ctx,id==='rest'?139:95,60,85,'#ff803980')
    if(id==='deep'||id==='siltgate-cistern'||id==='troll-hall')glow(ctx,110,42,108,'#80f4ff56')
    if(map==='ashvault-foundry'||map==='cinderstep-pass'||id==='deep'||id==='stormglass-ridge'){
      for(let i=0;i<27;i++){
        ctx.fillStyle=id==='deep'||id==='stormglass-ridge'?'#bbfaffab':'#ffbd41dd'
        ctx.fillRect(83*i%216,(i*i*13+7)%87,i%3===0?2:1,2)
      }
    }
    if(card){
      if(id==='aerie'){
        human(ctx,hero,25,80,1026,61)
        human(ctx,hero,51,91,1121,72)
        shadow(ctx,155,85,36)
      }else{
        human(ctx,hero,55,91,950,88)
        shadow(ctx,158,92,33)
      }
      const [pose,...rect]=card.boss
      crop(ctx,raid,...raidFrames[pose],...rect)
    }else if(camp)human(ctx,hero,id==='rest'?87:94,id==='rest'?83:92,id==='rest'?608:418,95)
    else {
      const pose={woodland:950,outpost:855,mountain:1026,'slatewater-ford':874,'cinderstep-pass':950,
        'stormglass-ridge':1026,'sunbreak-summit':855,arena:855,'wolf-den':950,
        'troll-hall':855,'ashvault-foundry':950,deep:1026}[id]??1121
      const team=boss&&id!=='deep'
      if(team)human(ctx,hero,34,76,1026,65)
      const left=id==='arena'?76:team?77:63
      human(ctx,hero,left,team?96:91,pose,85)
      if(id==='arena')human(ctx,hero,141,90,1121,86,true)
      else {
        shadow(ctx,148,91,boss?34:25)
        ctx.save();ctx.translate(148,91);ctx.scale(-1,1)
        frame(ctx,monsters,24,+foe*29+(boss?0:12),0,0,boss?108:87);ctx.restore()
      }
    }
    const shade=ctx.createLinearGradient(0,0,0,106)
    shade.addColorStop(0,'#070e2338');shade.addColorStop(.47,'#070e2300');shade.addColorStop(.83,'#070e2300');shade.addColorStop(1,'#070e235e')
    ctx.fillStyle=shade;ctx.fillRect(0,0,216,106)
    canvas.dataset.ready='true'
  }
  window.drawSchedule=()=>document.querySelectorAll('canvas[data-foe]').forEach(draw)
})()
