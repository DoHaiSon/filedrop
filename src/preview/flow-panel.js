// Preview-only panel (built with VITE_FLOW_PREVIEW=1) to compare the background looks
// at any speed and direction. Never part of the live site.
import './flow-panel.css';
import { setFlow, setFlowStyle, setFlowManual, setFlowQuiet, flowStyle } from '../ui/flow.js';

const LOOKS = [
  ['dots', 'Mới A: lưới chấm chảy'],
  ['chevron', 'Mới B: mũi tên kép'],
  ['arrows', 'Kiểu cũ'],
  ['streaks', 'Kiểu hiện tại'],
];
const DIRS = [['down', 'Nhận'], ['up', 'Gửi'], ['both', 'Cả hai']];

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids) e.append(k);
  return e;
}

export function mountFlowPanel() {
  const st = { look: 'dots', mbps: 4, dir: 'down', quiet: false, manual: true, open: true };
  setFlowStyle(st.look);
  setFlowManual(true);

  const apply = () => {
    setFlowStyle(st.look);
    setFlowQuiet(st.quiet ? true : null);
    setFlowManual(st.manual);
    if (st.manual) setFlow(st.dir, st.mbps * 1e6, 'preview');
    else setFlow(null, 0, 'preview');
    for (const b of lookBtns) b.setAttribute('aria-pressed', String(b.dataset.v === flowStyle()));
    for (const b of dirBtns) b.setAttribute('aria-pressed', String(b.dataset.v === st.dir));
    speedVal.textContent = st.mbps ? `${st.mbps} Mb/s` : 'đang chờ dữ liệu';
    manualRows.forEach((r) => { r.hidden = !st.manual; });
  };

  const lookBtns = LOOKS.map(([v, label]) => el('button', { type: 'button', 'data-v': v, onclick: () => { st.look = v; apply(); } }, label));
  const dirBtns = DIRS.map(([v, label]) => el('button', { type: 'button', 'data-v': v, onclick: () => { st.dir = v; apply(); } }, label));
  const speedVal = el('strong');
  const slider = el('input', { type: 'range', min: '0', max: '20', step: '0.5', value: String(st.mbps), 'aria-label': 'Tốc độ',
    oninput: (e) => { st.mbps = Number(e.target.value); apply(); } });
  const quiet = el('input', { type: 'checkbox', onchange: (e) => { st.quiet = e.target.checked; apply(); } });
  const real = el('input', { type: 'checkbox', onchange: (e) => { st.manual = !e.target.checked; apply(); } });
  const manualRows = [
    el('div', { class: 'fp-row' }, el('span', { class: 'fp-label' }, 'Hướng'), el('div', { class: 'fp-seg' }, ...dirBtns)),
    el('div', { class: 'fp-row' }, el('span', { class: 'fp-label' }, 'Tốc độ'), slider, speedVal),
  ];
  const body = el('div', { class: 'fp-body' },
    el('div', { class: 'fp-looks' }, ...lookBtns),
    ...manualRows,
    el('label', { class: 'fp-check' }, quiet, 'Thử chế độ ít chuyển động'),
    el('label', { class: 'fp-check' }, real, 'Dùng lượt nhận thử trên trang'),
  );
  const toggle = el('button', { type: 'button', class: 'fp-toggle', onclick: () => { st.open = !st.open; panel.classList.toggle('closed', !st.open); toggle.textContent = st.open ? 'Thu gọn' : 'Mở bảng so sánh'; } }, 'Thu gọn');
  const panel = el('aside', { class: 'flowpanel', 'aria-label': 'So sánh hiệu ứng nền' },
    el('div', { class: 'fp-head' }, el('strong', {}, 'So sánh hiệu ứng nền'), toggle), body);
  document.body.append(panel);
  apply();
}
