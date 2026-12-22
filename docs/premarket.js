'use strict';

const datePicker = document.getElementById('brief-day');
const report = document.getElementById('brief-frame');
const sizeButtons = document.querySelectorAll('[data-brief-size]');
const dates = window.PREMARKET_DATES || [];
let observer;
let textSize = 'normal';

const largeTextCSS = `
  body { font-size: 24px; line-height: 1.7; }
  h1 { font-size: 42px; }
  h2 { font-size: 30px; }
  header small, footer, .card span { font-size: 18px; }
  .card strong { font-size: 24px; }
  .card { overflow-wrap: anywhere; }
  .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .row {
    font-size: 19px;
    grid-template-columns: minmax(0, 1.3fr) minmax(12px, 1fr) max-content;
  }
`;

function applyTextSize() {
  try {
    const doc = report.contentDocument;
    if (!doc?.head) return;
    let style = doc.getElementById('brief-large-text');
    if (textSize === 'large') {
      if (!style) {
        style = doc.createElement('style');
        style.id = 'brief-large-text';
        style.textContent = largeTextCSS;
        doc.head.append(style);
      }
    } else {
      style?.remove();
    }
  } catch {
    // Some local file previews isolate frames.
  }
}

function setTextSize(value) {
  textSize = value;
  for (const button of sizeButtons) button.setAttribute('aria-pressed', String(button.dataset.briefSize === value));
  try { localStorage.setItem('brief-text-size', value); } catch {}
  applyTextSize();
}

try { textSize = localStorage.getItem('brief-text-size') === 'large' ? 'large' : 'normal'; } catch {}
for (const button of sizeButtons) {
  button.setAttribute('aria-pressed', String(button.dataset.briefSize === textSize));
  button.addEventListener('click', () => setTextSize(button.dataset.briefSize));
}

function loadReport() {
  if (!dates.includes(datePicker.value)) return;
  const key = datePicker.value;
  const day = key.slice(0, 10);
  const evening = key.endsWith('-evening');
  const file = 'briefs/' + key + '.html';
  observer?.disconnect();
  report.title = day + (evening ? ' 晚報' : ' 早報');
  if (window.dailyBriefs?.[key] && key !== '2026-11-24') {
    report.setAttribute('sandbox', 'allow-same-origin allow-popups allow-popups-to-escape-sandbox');
    report.srcdoc = window.dailyBriefs[key];
  } else {
    report.removeAttribute('sandbox');
    report.removeAttribute('srcdoc');
    report.src = file;
  }
  report.hidden = false;
  const url = new URL(location.href);
  url.searchParams.set('date', day);
  if (evening) url.searchParams.set('edition', 'evening');
  else url.searchParams.delete('edition');
  history.replaceState(null, '', url);
}

report.addEventListener('load', () => {
  try {
    applyTextSize();
    const content = report.contentDocument.querySelector('main');
    if (!content) return;
    observer?.disconnect();
    observer = new ResizeObserver(() => {
      report.style.height = Math.ceil(content.getBoundingClientRect().height + 2) + 'px';
    });
    observer.observe(content);
  } catch {
    // Local file previews can isolate frames.
    report.style.height = '85vh';
  }
});

for (const key of dates) {
  const label = key.endsWith('-evening') ? '晚報' : '早報';
  datePicker.add(new Option(`${key.slice(0, 10)} ${label}`, key));
}
if (dates.length) {
  const params = new URLSearchParams(location.search);
  const day = params.get('date');
  const requested = params.get('edition') === 'evening' ? `${day}-evening` : day;
  if (dates.includes(requested)) datePicker.value = requested;
  else if (dates.includes(day)) datePicker.value = day;
  datePicker.addEventListener('change', loadReport);
  loadReport();
} else {
  datePicker.disabled = true;
  document.getElementById('brief-status').hidden = false;
}
