// Composite the shipped atlas using only the placement data available to a client.
import { PixelCanvas } from './canvas.mjs';

const tiers = [1, 2, 3];
const rooms = ['', 'LODGE', 'TROPHY ROOM', 'GREAT HALL'];
const styles = ['firebird', 'frostglass', 'wildthorn'];
const trim = { firebird: 'gold2', frostglass: 'water1', wildthorn: 'grass1' };
// The selection saved after Undo in the approved Decorate walkthrough.
const mix = {
  style: 'frostglass', roof: 'firebird', door: 'wildthorn',
  furniture: 'frostglass', banner: 'firebird', rug: 'wildthorn',
};
const awards = ['kingslayer', 'bloodied', 'den-breaker', 'aerie-rescuer', 'warlords-end', 'victor'];

export function reviewHouse({ manifest, sprite, label, save, tinted }) {
  const homes = manifest.homes, skins = homes.skins, actor = manifest.actors.gladiator;
  const home = name => sprite(homes.atlas, name);
  const whole = style => ({ style });

  function scene(view, tier, choices) {
    const { width, height, order } = skins[view];
    const c = new PixelCanvas(width, height);
    for (const part of order) {
      const style = skins.styles[choices[part] ?? choices.style];
      const { frame, x, y } = style.tiers[tier][view][part];
      c.blit(home(frame).image, x, y);
    }
    return c;
  }

  function place(c, name, x, y) {
    const { image, anchor } = home(name);
    c.blit(image, x - anchor.x, y - anchor.y);
  }

  // Use the actual sleeper and visitor layers. Keep the sleep pivot when
  // mirroring, and sample the visitor at the game's three-quarter scale.
  function figure(c, asleep, female) {
    const point = asleep ? homes.sleep : homes.visitor;
    const offset = asleep ? skins.sleepOffset : skins.visitorOffset;
    const at = { x: point.x + offset.x, y: point.y + offset.y };
    const skin = female ? 0x9f6e4c : 0xeac3a0;
    const colors = { skin, cloth: asleep ? 0xbd3429 : 0x22a39d, hair: female ? 0xe6c06a : 0x5a3418 };
    const body = female ? 'body-female' : 'body';
    const dress = female ? 'cloth-female' : 'cloth';
    const suffix = asleep ? 'sleep/se/0' : 'idle/se/0';
    const layers = [body, dress, female ? 'hair-long' : 'hair', 'accent', 'held'];
    if (!asleep) layers.push('armor-light');
    const { image, anchor } = sprite(actor.atlas, body + '/' + suffix);
    const pose = new PixelCanvas(image.width, image.height);
    for (const layer of actor.layers) {
      if (!layers.includes(layer.id)) continue;
      const part = sprite(actor.atlas, layer.id + '/' + suffix);
      pose.blit(tinted(part.image, colors[layer.tint]), 0, 0);
    }
    if (asleep) {
      c.blit(pose, at.x - (pose.width - anchor.x), at.y - anchor.y, { flipX: true });
    } else {
      const scale = 0.75;
      const guest = new PixelCanvas(pose.width * scale, pose.height * scale);
      for (let y = 0; y < guest.height; y++) for (let x = 0; x < guest.width; x++) {
        const i = (Math.floor((y + 0.5) / scale) * pose.width + Math.floor((x + 0.5) / scale)) * 4;
        guest.data.set(pose.data.subarray(i, i + 4), (y * guest.width + x) * 4);
      }
      c.blit(guest, at.x - Math.round(anchor.x * scale), at.y - Math.round(anchor.y * scale));
    }
  }

  function room(tier, choices, visit) {
    const c = scene('inside', tier, choices);
    const { stand, spots } = homes.tiers[tier];
    const objects = spots.map(({ standX: x, standY: y }, i) => ({
      y, draw() {
        place(c, stand, x, y);
        place(c, homes.trophies[awards[i]], x, y - 15);
      },
    }));
    if (visit === 'asleep') objects.push({ y: homes.sleep.y, draw: () => figure(c, true, tier === 2) });
    if (visit) objects.push({ y: homes.visitor.y, draw: () => figure(c, false, tier !== 2) });
    for (const object of objects.sort((a, b) => a.y - b.y)) object.draw();
    return c;
  }

  // One native pixel grid per sheet. Do not rescale a scene to fit its cell.
  function sheet(name, rows) {
    const gap = 6, bar = 22;
    const width = gap + rows[0].reduce((n, cell) => n + cell.image.width + gap, 0);
    const height = gap + rows.reduce((n, row) => n + Math.max(...row.map(cell => cell.image.height)) + bar + gap, 0);
    const c = new PixelCanvas(width, height);
    c.paint(c.mask().rect(0, 0, width, height), 'outline');
    let y = gap;
    for (const row of rows) {
      const h = Math.max(...row.map(cell => cell.image.height));
      let x = gap;
      for (const { image, title, id, icon } of row) {
        const tone = trim[id];
        c.paint(c.mask().rect(x, y, image.width, bar + h), 'shadow');
        c.paint(c.mask().rect(x, y, image.width, 1), tone);
        if (icon) place(c, skins.styles[id].icon, x + 12, y + 11);
        label(c, title, x + (icon ? 25 : 6), y + 9, tone);
        c.blit(image, x, y + bar + (h - image.height) / 2);
        x += image.width + gap;
      }
      y += bar + h + gap;
    }
    for (const scale of [1, 4]) save(`house-${name}-${scale}x.png`, c, scale);
  }

  for (const view of ['outside', 'inside']) {
    sheet(view, styles.map(id => tiers.map(tier => ({
      id, icon: view === 'outside', title: skins.styles[id].name.toUpperCase() + ' / ' + rooms[tier],
      image: view === 'outside' ? scene(view, tier, whole(id)) : room(tier, whole(id)),
    }))));
  }
  sheet('mixed', tiers.map(tier => [
    { id: 'firebird', title: rooms[tier] + ' / SUN TILES / VINE ARCH', image: scene('outside', tier, mix) },
    { id: 'wildthorn', title: 'WINTER SILVER / SUNBURST / MEADOW BLOOM', image: room(tier, mix) },
  ]));
  sheet('guest', tiers.map(tier => ['asleep', 'away'].map(visit => {
    const id = styles[tier - 1];
    return {
      id, title: skins.styles[id].name.toUpperCase() + ' / ' + rooms[tier] + ' / OWNER ' + visit.toUpperCase(),
      image: room(tier, whole(id), visit),
    };
  })));
}
