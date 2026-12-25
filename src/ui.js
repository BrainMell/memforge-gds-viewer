const legendList = document.getElementById('legendList');
const legendCard = document.getElementById('legend');
const toolbar = document.getElementById('toolbar');
const tooltip = document.getElementById('tooltip');
const help = document.getElementById('help');

const THEME_KEY = 'viewer-theme';

export function isDark() {
  return document.body.classList.contains('dark');
}

export function toggleDark() {
  const dark = document.body.classList.toggle('dark');
  try {
    localStorage.setItem(THEME_KEY, dark ? 'dark' : 'light');
  } catch {
    return dark;
  }
  return dark;
}

function initTheme() {
  let saved = null;
  try {
    saved = localStorage.getItem(THEME_KEY);
  } catch {
    saved = null;
  }
  const dark = saved ? saved === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
  document.body.classList.toggle('dark', dark);
  setButtonActive('dark', dark);
}

export function initToolbar(actions) {
  initTheme();
  for (const button of toolbar.querySelectorAll('button')) {
    button.addEventListener('click', () => {
      const name = button.dataset.action;
      if (name === 'help') {
        help.classList.toggle('hidden');
        return;
      }
      const active = actions[name]();
      if (typeof active === 'boolean') button.classList.toggle('active', active);
    });
  }
  document.getElementById('legendToggle').addEventListener('click', () => {
    legendCard.classList.toggle('collapsed');
  });
  if (window.innerWidth < 700) legendCard.classList.add('collapsed');
}

export function showViewerUi() {
  toolbar.classList.remove('hidden');
  legendCard.classList.remove('hidden');
}

export function setButtonActive(name, active) {
  toolbar.querySelector(`[data-action="${name}"]`).classList.toggle('active', active);
}

export function buildLegend(entries, { onToggle, onHover }) {
  legendList.innerHTML = '';
  const rows = [];
  for (const entry of entries) {
    const row = document.createElement('button');
    row.className = 'legendRow';
    const swatch = document.createElement('span');
    swatch.className = 'swatch';
    const words = document.createElement('span');
    const label = document.createElement('b');
    label.textContent = entry.label;
    const text = document.createElement('small');
    text.textContent = entry.text;
    words.append(label, text);
    row.append(swatch, words);
    row.addEventListener('click', () => onToggle(entry));
    row.addEventListener('mouseenter', () => onHover(entry));
    row.addEventListener('mouseleave', () => onHover(null));
    legendList.appendChild(row);
    rows.push({ entry, row, swatch });
  }
  return function refresh(isVisible, colorOf) {
    for (const { entry, row, swatch } of rows) {
      row.classList.toggle('off', !isVisible(entry));
      swatch.style.background = colorOf(entry);
    }
  };
}

export function showTooltip(x, y, title, text, detail) {
  tooltip.querySelector('b').textContent = title;
  tooltip.querySelector('span').textContent = text;
  tooltip.querySelector('small').textContent = detail;
  tooltip.classList.remove('hidden');
  tooltip.style.left = `${Math.min(x + 14, window.innerWidth - tooltip.offsetWidth - 8)}px`;
  tooltip.style.top = `${Math.min(y + 14, window.innerHeight - tooltip.offsetHeight - 8)}px`;
}

export function hideTooltip() {
  tooltip.classList.add('hidden');
}

export function setHeightNote(scale) {
  document.getElementById('heightNote').textContent =
    scale > 1.05
      ? `Heights are stretched ${scale.toFixed(1)}× so the layers are easier to see.`
      : '';
}

export function setBlocksAvailable(available) {
  for (const name of ['blocks', 'tour', 'read', 'write']) {
    toolbar.querySelector(`[data-action="${name}"]`).classList.toggle('hidden', !available);
  }
}

export function showTour({ step, total, kind, stop, playing }, actions) {
  const card = document.getElementById('tour');
  card.querySelector('small').textContent = `${kind} · step ${step + 1} of ${total}`;
  card.querySelector('b').textContent = stop.title;
  card.querySelector('p').textContent = stop.text;
  card.querySelector('progress').value = (step + 1) / total;
  card.querySelector('[data-tour="play"]').textContent = playing ? 'Pause' : 'Play';
  card.style.borderTopColor = stop.block.color;
  for (const button of card.querySelectorAll('button')) {
    button.onclick = actions[button.dataset.tour];
  }
  card.classList.remove('hidden');
}

export function hideTour() {
  document.getElementById('tour').classList.add('hidden');
}

export function setPerformanceNote(heavy) {
  document.getElementById('performanceNote').classList.toggle('hidden', !heavy);
}

const WELCOME_KEY = 'viewer-welcomed';

export function showWelcome(actions) {
  try {
    if (localStorage.getItem(WELCOME_KEY)) return;
  } catch {
    return;
  }
  const card = document.getElementById('welcome');
  for (const button of card.querySelectorAll('button')) {
    button.onclick = () => {
      hideWelcome();
      actions[button.dataset.welcome]?.();
    };
  }
  card.classList.remove('hidden');
}

export function hideWelcome() {
  document.getElementById('welcome').classList.add('hidden');
  try {
    localStorage.setItem(WELCOME_KEY, '1');
  } catch {
    return;
  }
}
