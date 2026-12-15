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

// The same information as one compact line, for the receiver's list of devices:
// icon, path name and a three-step track. The longer explanation sits in the tooltip.
export function routePill(r) {
  const at = STEPS.indexOf(r);
  return h('div', { class: 'routepill route-' + r, role: 'status', tattr: { title: `route.${r}.d` } },
    h('span', { class: 'route-icon', 'aria-hidden': 'true' }, h('span', { class: 'route-ring' }), icon(ICONS[r], 15)),
    h('span', { class: 'rp-text' },
      h('span', { class: 'route-kicker', t: 'route.title' }),
      h('strong', { class: 'route-name', t: `route.${r}` })),
    h('span', { class: 'rp-track', 'aria-hidden': 'true' },
      ...STEPS.map((s, i) => h('span', { class: 'rp-seg' + (i === at ? ' on' : i < at ? ' past' : ''), tattr: { title: `route.${s}.short` } }))),
  );
}
