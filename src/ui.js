const legendList = document.getElementById('legendList');
const legendCard = document.getElementById('legend');
const toolbar = document.getElementById('toolbar');
const tooltip = document.getElementById('tooltip');
const help = document.getElementById('help');

export function initToolbar(actions) {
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
