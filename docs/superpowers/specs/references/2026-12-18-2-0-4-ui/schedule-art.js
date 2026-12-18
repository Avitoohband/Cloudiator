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
    "ironwake-redoubt":["raids/ironwake-redoubt.8754375ebf.png",{"sluice-gate":[396,68,111,109],
    "floodwall-tower":[601,68,119,119],
    "blue-beacon":[146,189,38,45]}],
    "cinder-aerie":["raids/cinder-aerie.a9ca851510.png",{"signal-door":[629,68,118,114],
    "obsidian-buttress":[877,68,42,59],
    "signal-lamp":[921,68,35,58]}],
    "raid-art":["raids/actors.d162d92d1a.png",{"veyr/breath":[324,0,160,88]}]}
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
    aerie:[['signal-door',22,82,82],['obsidian-buttress',198,79,69],['signal-lamp',11,96,50]],
    raid:[['floodwall-tower',28,78,88],['sluice-gate',155,77,78],['blue-beacon',205,91,56]]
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
  // Custom pixel study for the Keeper, with a heavy visor, tide-blue mail and chain.
  function keeper(ctx,x,y,unit){
    const palette={x:'#100f1d',s:'#34465f',l:'#839ba9',h:'#d6dcda',b:'#25748b',c:'#57ebff',o:'#fabb56'}
    const rows=[
      '...x...xx...x...', '...lx.xhhx.xl...', '...xllhhhhllx...', '....xlsllslx....',
      '....xscxxcsx....', '...xxsxxxxsxx...', '.xhlxxsllsxxlhx.', 'xhhlllooooolllhx',
      'xllsxbsoosbxsslx','xssxxblhhlbxxssx','.xxlxbsllsbxlxx.', '.xllxslslslxllx.',
      '.xlosxooooxsolx.', '.xssxblslsbxssx.', '..xxbbhllhbbxx..','...xbllllllbx...',
      '...xllsxxsllx...', '...xssxxxxssx...', '..xllsx..xsllx..','.xxxxxx..xxxxxx.'
    ]
    rows.forEach((line,j)=>[...line].forEach((letter,i)=>{
      if(letter!=='.'){ctx.fillStyle=palette[letter];ctx.fillRect(x+(i-8)*unit,y+(j-20)*unit,unit,unit)}
    }))
    for(let j=0;j<8;j++){
      ctx.strokeStyle=j%2?'#8d96a7':'#273047';ctx.lineWidth=2
      ctx.strokeRect(x-unit*(5+j),y-unit*(7-j*.6),unit+2,unit+1)
    }
  }
  // Both raid maps have props, but no close-up strip. Paint stepped ridges over a banded sky.
  function skyline(ctx,fire){
    const bands=fire?['#492339','#87303a','#ab4231','#d15e39','#f09b4a']:['#212640','#304767','#536e8c','#75969e','#adbfba']
    bands.forEach((color,i)=>{ctx.fillStyle=color;ctx.fillRect(0,i*14,216,15)})
    ctx.fillStyle=fire?'#ffcd79':'#e4ece8'
    for(let i=-15;i<=15;i++){const r=Math.round(Math.sqrt(225-i*i));ctx.fillRect(88-r,32+i,r*2,1)}
    for(let i=0;i<216;i+=2){
      const h=Math.floor(39+16*Math.sin(i*.062)+8*Math.cos(i*.17)+2*Math.sin(i*.43))
      ctx.fillStyle=fire?'#58243a':'#283550';ctx.fillRect(i,72-h,2,h)
    }
    ctx.fillStyle=fire?'#703739':'#445c66';ctx.fillRect(0,68,216,38)
    for(let n=0;n<130;n++){
      ctx.fillStyle=n%5?'#17162e45':fire?'#f26838':'#a8cece'
      ctx.fillRect(n*79%216,69+n*73%37,n%8+1,1)
    }
  }
  function glow(ctx,x,y,r,color){
    const g=ctx.createRadialGradient(x,y,0,x,y,r)
    g.addColorStop(0,color);g.addColorStop(1,'transparent');ctx.fillStyle=g;ctx.fillRect(0,0,216,106)
  }
  async function draw(canvas){
    const {site:id,foe}=canvas.dataset
    const portrait=!id, map=maps[id]||id, set=sheets[map]
    const [back,hero,monsters,props,dragon]=[atlases.closeups.image,atlases.gladiators.image,'actors/creatures.c06c945042.png',set?.[0],sheets['raid-art'][0]].map(p=>p&&get(p))
    await Promise.all([back,hero,monsters,props,dragon].filter(Boolean).map(img=>img.decode()))
    const ctx=canvas.getContext('2d')
    ctx.imageSmoothingEnabled=false
    if(portrait){
      if(foe==='keeper')keeper(ctx,32,53,2)
      else if(foe==='veyr')crop(ctx,dragon,360,17,65,59,0,3,64,58)
      else frame(ctx,monsters,24,+foe*29,32,60,74)
      return
    }
    if(id==='aerie'||id==='raid')skyline(ctx,id==='aerie')
    else {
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
    if(id==='rest'||map==='ashvault-foundry'||map==='cinderstep-pass'||id==='aerie')glow(ctx,id==='rest'?139:95,60,85,'#ff803980')
    if(id==='deep'||id==='siltgate-cistern'||id==='troll-hall')glow(ctx,110,42,108,'#80f4ff56')
    if(id==='raid'||id==='aerie'||map==='ashvault-foundry'||map==='cinderstep-pass'||id==='deep'||id==='stormglass-ridge'){
      for(let i=0;i<27;i++){
        ctx.fillStyle=id==='raid'||id==='deep'||id==='stormglass-ridge'?'#bbfaffab':'#ffbd41dd'
        ctx.fillRect(83*i%216,(i*i*13+7)%87,i%3===0?2:1,2)
      }
    }
    if(camp)human(ctx,hero,id==='rest'?87:94,id==='rest'?83:92,id==='rest'?608:418,95)
    else {
      const pose={woodland:950,outpost:855,mountain:1026,'slatewater-ford':874,'cinderstep-pass':950,
        'stormglass-ridge':1026,'sunbreak-summit':855,raid:950,arena:855,'wolf-den':950,
        'troll-hall':855,'ashvault-foundry':950,deep:1026}[id]??1121
      const team=boss&&id!=='deep'
      if(team||id==='aerie')human(ctx,hero,id==='aerie'?18:34,76,1026,id==='aerie'?57:65)
      const left=id==='aerie'?51:id==='arena'?76:team?77:63
      human(ctx,hero,left,team?96:91,pose,id==='aerie'?72:85)
      if(id==='arena')human(ctx,hero,141,90,1121,86,true)
      else if(id==='aerie')crop(ctx,dragon,...sheets['raid-art'][1]['veyr/breath'],47,0,170,94)
      else if(id==='raid'){shadow(ctx,147,91,34);keeper(ctx,147,91,4)}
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
