// Read back the shipped frames and the same placements the cards can use.
// The sheets are unfiltered so a one-pixel gap or fringe is visible at 4×.
import { PixelCanvas } from './canvas.mjs';

function fit(src, width, height) {
  if (src.width === width && src.height === height) return src;
  const out = new PixelCanvas(width, height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const col = Math.floor((x + .5) * src.width / width);
    const row = Math.floor((y + .5) * src.height / height);
    const i = (row * src.width + col) * 4;
    out.data.set(src.data.subarray(i, i + 4), (y * width + x) * 4);
  }
  return out;
}

export function scheduleBackdrop(frame, site, recipe) {
  const card = new PixelCanvas(216, 106).blit(frame('raid-art', recipe.sky), 0, 0);
  for (const [key, x, y, w, h] of recipe.layers) card.blit(fit(frame(site, key), w, h), x, y);
  return card;
}

const block = (c, x, y, w, h, color) => c.paint(c.mask().rect(x, y, w, h), color);
function paper(w, h) {
  const c = new PixelCanvas(w, h);
  return block(c, 0, 0, w, h, 'hall1');
}

export function reviewSchedule({ manifest, frame, label, save }) {
  const { atlas, cards, foes, keeper } = manifest.raidArt;
  const sprite = key => frame(atlas, key);
  const both = (name, sheet) => {
    for (const s of [1, 4]) save(`${name}-${s}x.png`, sheet, s);
  };
  const title = (c, text, x, y, color = 'menuGold2') => label(c, text.toUpperCase(), x, y, color);
  const fill = (c, x, y, w, h) => {
    block(c, x, y, w, h, 'dusk3');
    block(c, x, y + h - 6, w, 6, 'dusk4');
  };
  function battle(c, site, recipe) {
    const shadow = (x, y, r) => {
      const mask = c.mask().rect(x - r, y - 2, r * 2, 5).rect(x - r + 6, y - 4, r * 2 - 12, 9);
      mask.forEach((x, y) => {
        const i = (y * c.width + x) * 4;
        for (let channel = 0; channel < 3; channel++) c.data[i + channel] = Math.round(c.data[i + channel] * .65);
      });
    };
    const player = (pose, layers, x, y, size) => {
      shadow(x, y, 18);
      for (const layer of layers) {
        const image = frame('gladiators', `${layer}/${pose}`);
        c.blit(fit(image, size, size), Math.round(x - size / 2), Math.round(y - size * 58 / 64));
      }
    };
    const plate = ['body', 'cloth', 'armor-heavy', 'accent', 'head-helmet', 'head-helmet-crest'];
    if (site === 'cinder-aerie') {
      player('shoot/se/2', ['body-female', 'cloth-female', 'hair-ponytail', 'armor-light', 'accent', 'weapon-bow'], 25, 80, 61);
      player('defend/se/1', [...plate, 'weapon-sword', 'offhand-shield'], 51, 91, 72);
      shadow(155, 85, 36);
    } else {
      player('thrust/se/2', [...plate, 'weapon-spear'], 55, 91, 88);
      shadow(158, 92, 33);
    }
    const [key, x, y, w, h] = recipe.boss;
    c.blit(fit(sprite(key), w, h), x, y);
  }

  const overview = paper(468, 542);
  function portraits(ids, y) {
    ids.forEach((id, i) => {
      const x = Math.round((i + .5) * overview.width / ids.length);
      const { name, portrait } = foes[id];
      const boss = id === 'veyr' || id === 'ironwake-keeper';
      block(overview, x - 33, y - 1, 66, 66, boss ? 'gold3' : 'dusk5');
      block(overview, x - 32, y, 64, 64, boss ? 'hall7' : 'dusk4');
      overview.blit(sprite(portrait), x - 32, y);
      const caption = name.split(',')[0];
      title(overview, caption, x - caption.length * 2, y + 70, boss ? 'gold1' : 'menuBlue1');
    });
  }
  for (const [site, y, name] of [['cinder-aerie', 0, 'The Cinder Aerie'], ['ironwake-redoubt', 222, 'Ironwake Redoubt']]) {
    const recipe = cards[site];
    const c = scheduleBackdrop(frame, site, recipe);
    title(overview, name + ' / backdrop', 12, y + 9);
    title(overview, name + ' / schedule', 240, y + 9);
    overview.blit(c, 12, y + 21);
    battle(c, site, recipe);
    overview.blit(c, 240, y + 21);
    portraits(recipe.foes, y + 138);
  }
  title(overview, 'Ironwake Redoubt / Party only', 12, 451);
  portraits(cards['ironwake-redoubt'].partyOnly, 462);
  both('cards', overview);

  const cues = paper(352, 226);
  Object.entries(keeper).forEach(([cue, key], i) => {
    const x = 10 + (i % 2) * 172, y = 10 + Math.floor(i / 2) * 110;
    title(cues, cue, x, y);
    fill(cues, x, y + 10, 160, 88);
    cues.blit(sprite(key), x, y + 10);
  });
  both('keeper', cues);

  // Each block includes all 29 SE frames, a portrait and two mirror checks.
  const aerie = cards['cinder-aerie'], fort = cards['ironwake-redoubt'];
  for (const [page, ids] of [
    ['aerie-and-keeper', [...aerie.foes.slice(0, -1), 'ironwake-keeper']],
    ['ironwake', fort.foes.slice(0, -1)], ['ironwake-party', fort.partyOnly],
  ]) {
    const sheet = paper(544, ids.length * 310 + 4);
    ids.forEach((id, i) => {
      const { name, animations, portrait } = foes[id];
      const y = i * 310 + 4;
      title(sheet, name, 9, y + 3);
      const row = (index, groups) => {
        let col = 0;
        for (const [action, mirror] of groups) {
          const py = y + 13 + index * 74;
          const keys = action === 'portrait' ? [portrait] : manifest.animations[animations[action].se].frames;
          const samples = mirror ? [keys[mirror - 1]] : keys;
          const x = 9 + col * 66;
          title(sheet, action + (mirror ? ' SW' : ''), x, py, 'menuBlue1');
          for (const key of samples) {
            const px = 9 + col++ * 66;
            fill(sheet, px, py + 7, 64, 64);
            sheet.blit(sprite(key), px, py + 7, { flipX: Boolean(mirror) });
          }
        }
      };
      row(0, [['idle'], ['hit'], ['defend']]);
      row(1, [['walk'], ['portrait'], ['idle', 1]]);
      row(2, [['attack'], ['evade'], ['attack', 3]]);
      row(3, [['victory'], ['defeat']]);
    });
    both(page, sheet);
  }
}
