// A card that shows which network path a connection uses (see connectionRoute in peer-route.js),
// as one of three steps: same network, direct over the internet, or through a relay.
import { h } from './dom.js';
import { icon } from './icons.js';

const STEPS = ['local', 'direct', 'relay'];
const ICONS = { local: 'wifi', direct: 'globe', relay: 'server' };

export function routeTag(r) {
  return h('div', { class: 'routecard route-' + r, role: 'status' },
    h('span', { class: 'route-icon', 'aria-hidden': 'true' }, h('span', { class: 'route-ring' }), icon(ICONS[r], 20)),
    h('div', { class: 'route-body' },
      h('p', { class: 'route-kicker', t: 'route.title' }),
      h('p', { class: 'route-name', t: `route.${r}` }),
      h('p', { class: 'route-desc', t: `route.${r}.d` }),
      h('ol', { class: 'route-steps', 'aria-hidden': 'true' },
        ...STEPS.map((s) => h('li', { class: s === r ? 'on' : STEPS.indexOf(s) < STEPS.indexOf(r) ? 'past' : '' },
          h('span', { class: 'route-dot' }), h('span', { t: `route.${s}.short` }))))));
}
