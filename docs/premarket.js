'use strict';

const datePicker = document.getElementById('brief-day');
const report = document.getElementById('brief-frame');
const dates = window.PREMARKET_DATES || [];
let observer;

function loadReport() {
  if (!dates.includes(datePicker.value)) return;
  const file = 'briefs/' + datePicker.value + '.html';
  observer?.disconnect();
  report.title = datePicker.value + ' 台股與美股每日快訊';
  if (window.dailyBriefs && datePicker.value !== '2026-11-24') {
    report.setAttribute('sandbox', 'allow-same-origin allow-popups allow-popups-to-escape-sandbox');
    report.srcdoc = window.dailyBriefs[datePicker.value];
  } else {
    report.removeAttribute('sandbox');
    report.removeAttribute('srcdoc');
    report.src = file;
  }
  report.hidden = false;
  const url = new URL(location.href);
  url.searchParams.set('date', datePicker.value);
  history.replaceState(null, '', url);
}

report.addEventListener('load', () => {
  try {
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

for (const day of dates) datePicker.add(new Option(day, day));
if (dates.length) {
  const requested = new URLSearchParams(location.search).get('date');
  if (dates.includes(requested)) datePicker.value = requested;
  datePicker.addEventListener('change', loadReport);
  loadReport();
} else {
  datePicker.disabled = true;
  document.getElementById('brief-status').hidden = false;
}
