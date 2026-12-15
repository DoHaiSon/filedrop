// A small tag that says which network path a connection uses (see connectionRoute in peer.js).
import { h } from './dom.js';
import { icon } from './icons.js';

export function routeTag(r) {
  return h('span', { class: 'route route-' + r, tattr: { title: `route.${r}.d` } },
    icon(r === 'relay' ? 'shield' : r === 'local' ? 'wifi' : 'zap', 13), h('span', { t: `route.${r}` }));
}
