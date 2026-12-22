import * as woodland from './woodland.mjs';
import * as outpost from './outpost.mjs';
import * as mountain from './mountain.mjs';
import * as ford from './slatewater-ford.mjs';
import * as pass from './cinderstep-pass.mjs';
import * as ridge from './stormglass-ridge.mjs';
import * as summit from './sunbreak-summit.mjs';
import * as cistern from './siltgate-cistern.mjs';
import * as foundry from './ashvault-foundry.mjs';
import * as bastion from './skychain-bastion.mjs';
import * as deep from './deep.mjs';

export const OUTSIDE = {
  woodland, outpost, mountain,
  'slatewater-ford': ford, 'cinderstep-pass': pass,
  'stormglass-ridge': ridge, 'sunbreak-summit': summit,
  'siltgate-cistern': cistern, 'ashvault-foundry': foundry, 'skychain-bastion': bastion, deep,
};
