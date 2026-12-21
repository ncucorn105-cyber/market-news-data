'use strict';
const categories = ['國際情勢', '政策', '股票', '商業', '其他'];
const coreMarkets = new Map([
  ['TW', '台灣'], ['US', '美國'], ['JP', '日本'], ['KR', '南韓'], ['CN', '中國大陸']
]);
const pageSize = 12;
const dailyBriefs = {
  '2026-11-24': '黃仁勳回任緩解供應鏈疑慮，帶動台積電與亞洲 AI 股反彈，但對中晶片出口限制仍帶來壓力。',
  '2026-11-25': '較昨日轉弱，AI 融資成本與資料中心出口限制壓抑投資情緒，戴爾上修財測提供支撐。',
  '2026-11-26': '較昨日轉弱，關稅提案及 AI 股賣壓拖累情緒，SpaceX 部署獲准與日本記憶體股反彈提供支撐。'
};
const el = id => document.getElementById(id);
const dataDate = Object.keys(window.NEWS_ARCHIVE.days).sort().at(-1);
const marketPicker = el('market-filter');
const query = el('query');
let records = [];
let snapshot;
let history = {};
let page = 1;
const trendLimit = 30;
let trendDays = [];
let trendStart = 0;
let trendPosition = 0;
let trendFrame = 0;
let trendPoints = [];
let activeTrendPoint = null;

function node(tag, text, css) {
  const result = document.createElement(tag);
  if (text != null) result.textContent = text;
  if (css) result.className = css;
  return result;
}

function archive() {
  const days = window.NEWS_ARCHIVE.days;
  return Object.fromEntries(Object.entries(days).map(([day, items]) => [
    day, items.map(item => /^英國[／/]全球$/.test(item.market) ? {...item, market: '英國'} : item)
  ]));
}

const mood = SentimentModel.mood;

function tone(score) {
  if (!Number.isFinite(score)) return 'neutral';
  return score < 40 ? 'negative' : score >= 60 ? 'positive' : 'neutral';
}

function topTags(items, limit, compareTerms = (a, b) => a.localeCompare(b, 'zh-Hant')) {
  const counts = new Map();
  for (const item of items) for (const tag of new Set(item.tags)) counts.set(tag, (counts.get(tag) || 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || compareTerms(a[0], b[0])).slice(0, limit);
}

function dateOffset(date, days) {
  return new Date(Date.parse(date + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);
}

function change(current, previous) {
  if (!Number.isFinite(current) || !Number.isFinite(previous)) return null;
  return Math.round((current - previous) * 10) / 10;
}

function showChange(target, current, delta) {
  target.textContent = !Number.isFinite(current) ? '無當日分數' : delta == null ? '無昨日分數' : delta === 0 ? '較昨日持平' :
    '較昨日 ' + (delta > 0 ? '↑ +' : '↓ −') + Math.abs(delta).toFixed(1);
  target.className = 'delta ' + (delta > 0 ? 'positive' : delta < 0 ? 'negative' : 'neutral');
}

const taipeiClock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Taipei', dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23'
});

function taipeiDateTime(value) {
  const stamp = Date.parse(value);
  return /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(stamp)
    ? taipeiClock.format(stamp) : '';
}

function renderDrivers(delta) {
  const signals = snapshot.included.map(item => ({
    item, impact: SentimentModel.articleWeight(item, dataDate, snapshot.cutoff) * item.rating.s
  })).sort((a, b) => b.impact - a.impact);
  const up = signals.filter(entry => entry.impact > 0).slice(0, 3);
  const down = signals.filter(entry => entry.impact < 0).reverse().slice(0, 3);
  for (const [id, entries] of [['drivers-up', up], ['drivers-down', down]]) {
    const list = el(id);
    list.replaceChildren();
    if (!entries.length) list.append(node('li', '當日沒有符合條件的新聞。', 'no-driver'));
    for (const {item} of entries) {
      const row = node('li');
      const firstSentence = item.summary.match(/^[^。！？]+[。！？]?/)?.[0] || item.summary;
      const link = node('a', firstSentence);
      link.title = item.rating.reason;
      link.href = item.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      const meta = node('small', item.market + ' · ' + item.source);
      const published = taipeiDateTime(item.time);
      const date = item.time?.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
      if (published) {
        const time = node('time', published + ' 台北時間');
        time.dateTime = item.time;
        meta.append(' · ', time);
      } else {
        meta.append(' · ', date ? date + '（時間未核實）' : '發布時間未核實');
      }
      row.append(link, meta);
      list.append(row);
    }
  }
  const reason = entry => entry?.item.rating.reason.trim().replace(/[。！？；.!?]+$/, '');
  const priority = delta < 0 ? [down[0], up[0]] : [up[0], down[0]];
  const clauses = priority.map(reason).filter(Boolean);
  const opening = delta > 0 ? '較昨日轉強' : delta < 0 ? '較昨日轉弱' :
    delta === 0 ? '較昨日持平' : '當日情緒' + mood(snapshot.global);
  const date = dataDate;
  const brief = clauses.length && (date === '2026-11-24' || delta < 0)
    ? dailyBriefs[date] : null;
  const generated = clauses.length ? opening + '，' + clauses.join('，同時') + '。' :
    snapshot.included.length ? opening + '，當日納入新聞未顯示明確的推升或拖累方向。' :
      '當日沒有足夠的 AI 新聞可計算指數。';
  el('index-summary').textContent = brief || generated;
}

const shortDate = date => date.slice(5).replace('-', '/');

function drawTrend() {
  if (!snapshot) return;
  const chart = el('trend-line');
  const {width, height} = chart.getBoundingClientRect();
  if (!width || !height) return;
  const pixels = window.devicePixelRatio || 1;
  chart.width = Math.round(width * pixels);
  chart.height = Math.round(height * pixels);
  const context = chart.getContext('2d');
  context.scale(pixels, pixels);
  const left = 28, right = width - 9, top = 10, bottom = height - 24;
  const span = Math.min(trendDays.length, trendLimit) - 1;
  const x = i => span > 0 ? left + (right - left) * (i - trendPosition) / span : (left + right) / 2;
  const y = score => bottom - (bottom - top) * score / 100;
  context.font = '12px system-ui';
  context.fillStyle = '#bdcfe4';
  context.strokeStyle = '#47627a';
  for (const score of [0, 50, 100]) {
    context.fillText(score, 0, y(score) + 4);
    context.beginPath();
    context.moveTo(left, y(score));
    context.lineTo(right, y(score));
    context.stroke();
  }
  trendPoints = [];
  if (!trendDays.length) return;
  const visibleStart = Math.round(trendPosition);
  if (span === 0) {
    context.textAlign = 'center';
    context.fillText(shortDate(trendDays[0].date), x(0), height - 3);
  } else {
    context.fillText(shortDate(trendDays[visibleStart].date), left, height - 3);
    context.textAlign = 'right';
    context.fillText(shortDate(trendDays[visibleStart + span].date), right, height - 3);
  }
  context.save();
  context.beginPath();
  context.rect(left - 4, 0, right - left + 8, bottom + 4);
  context.clip();
  context.strokeStyle = '#75dacf';
  context.fillStyle = '#a8f2e8';
  context.lineWidth = 2.5;
  context.beginPath();
  const first = Math.floor(trendPosition);
  const last = Math.ceil(trendPosition + span);
  context.moveTo(x(first), y(trendDays[first].score));
  for (let i = first + 1; i <= last; i++) context.lineTo(x(i), y(trendDays[i].score));
  context.stroke();
  for (let i = first; i <= last; i++) {
    const px = x(i), py = y(trendDays[i].score);
    if (px >= left - .5 && px <= right + .5) trendPoints.push({index: i, x: px, y: py});
    context.beginPath();
    context.arc(px, py, i === activeTrendPoint ? 5 : 3, 0, Math.PI * 2);
    context.fill();
  }
  context.restore();
  positionTrendTooltip();
}

function positionTrendTooltip() {
  const tooltip = el('trend-tooltip');
  const point = trendPoints.find(({index}) => index === activeTrendPoint);
  tooltip.hidden = !point;
  if (!point) return;
  const {date, score} = trendDays[point.index];
  const text = date + ' · ' + score.toFixed(1) + ' 分';
  if (tooltip.textContent !== text) tooltip.textContent = text;
  const maxLeft = el('trend-line').clientWidth - tooltip.offsetWidth;
  tooltip.style.left = Math.max(0, Math.min(maxLeft, point.x - tooltip.offsetWidth / 2)) + 'px';
  const above = point.y - tooltip.offsetHeight - 8;
  tooltip.style.top = (above < 0 ? point.y + 8 : above) + 'px';
}

function selectTrendPoint(index) {
  if (activeTrendPoint === index) return;
  activeTrendPoint = index;
  drawTrend();
}

function inspectTrendPointer(event) {
  const bounds = el('trend-line').getBoundingClientRect();
  let distance = event.pointerType === 'touch' ? 27 : 16;
  let closest = null;
  for (const point of trendPoints) {
    const offset = Math.hypot(event.clientX - bounds.left - point.x, event.clientY - bounds.top - point.y);
    if (offset < distance) {
      closest = point.index;
      distance = offset;
    }
  }
  selectTrendPoint(closest);
}

function renderTrend() {
  activeTrendPoint = null;
  el('trend-tooltip').hidden = true;
  const windowEnd = trendStart + trendLimit;
  const shown = trendDays.slice(trendStart, windowEnd);
  const describe = ({date, score}) => shortDate(date) + ' ' + score.toFixed(1);
  el('trend-title').textContent = shown.length >= trendLimit ? '30 筆 AI 情緒走勢' : 'AI 情緒走勢';
  el('trend-coverage').textContent = shown.length
    ? shortDate(shown[0].date) + ' – ' + shortDate(shown.at(-1).date) + ' · ' + shown.length + ' 筆'
    : '尚無分數';
  el('trend-line').setAttribute('aria-label', '全球 AI 投資情緒指數走勢。' +
    (shown.length ? shown.map(describe).join('、') : '無分數'));
  el('trend-controls').hidden = trendDays.length <= trendLimit;
  el('trend-prev').disabled = trendStart === 0;
  el('trend-next').disabled = windowEnd >= trendDays.length;
  drawTrend();
}

function moveTrend(offset) {
  const next = Math.max(0, Math.min(trendStart + offset, trendDays.length - trendLimit));
  if (next === trendStart) return;
  cancelAnimationFrame(trendFrame);
  const from = trendPosition;
  trendStart = next;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    trendPosition = next;
    renderTrend();
    return;
  }
  const start = performance.now();
  function slide(now) {
    const t = Math.min(1, (now - start) / 330);
    trendPosition = t === 1 ? next : from + (next - from) * (1 - (1 - t) ** 3);
    drawTrend();
    if (t < 1) trendFrame = requestAnimationFrame(slide);
  }
  renderTrend();
  trendFrame = requestAnimationFrame(slide);
}

function renderOverview() {
  const {groups, global: avg, included} = snapshot;
  const previous = history[dateOffset(dataDate, -1)];
  const dailyChange = change(avg, previous?.global);
  el('average').textContent = avg == null ? '—' : avg.toFixed(1);
  el('average').className = tone(avg);
  el('mood').textContent = mood(avg);
  showChange(el('index-delta'), avg, dailyChange);
  el('marker').hidden = avg == null;
  if (avg != null) el('marker').style.left = avg + '%';
  renderDrivers(dailyChange);
  renderTrend();
  el('total').textContent = records.length;
  el('eligible').textContent = included.length + ' 則納入指數';
  el('coverage').textContent = groups.length;
  const top = topTags(records, 3, (a, b) => a < b ? -1 : Number(a > b));
  const ranking = el('top-tags');
  ranking.replaceChildren();
  for (const [term, count] of top) {
    const row = node('li', '#' + term);
    row.append(node('small', ' ' + count + ' 則'));
    ranking.append(row);
  }
  const markets = new Map(groups.map(group => [group.code, group]));
  const prior = new Map(previous?.groups.map(group => [group.code, group.score]));
  const core = [...coreMarkets].map(([code, market]) => markets.get(code) ||
    {code, market, items: [], included: []});
  const others = groups.filter(group => !coreMarkets.has(group.code));
  el('other-market-title').textContent = '其他市場（' + others.length + '）';
  renderMarkets(el('market-grid'), core, prior, true);
  renderMarkets(el('other-market-grid'), others, prior);
}

function renderMarkets(grid, groups, prior, fixedOrder = false) {
  grid.replaceChildren();
  const ranked = groups.map(group => ({...group, delta: change(group.score, prior.get(group.code))}));
  const movement = group => group.delta == null ? -1 : Math.abs(group.delta);
  if (!fixedOrder) ranked.sort((a, b) => movement(b) - movement(a) || (b.score ?? -1) - (a.score ?? -1));
  for (const {market, items, included, score, delta} of ranked) {
    const button = node('button', null, 'market');
    button.type = 'button';
    button.dataset.market = market;
    button.setAttribute('aria-pressed', String(market === marketPicker.value));
    const heading = node('span', null, 'market-top');
    const marketText = node('span', market + ' ');
    marketText.append(node('small', included.length + '/' + items.length + ' 則'));
    const scoreLabel = node('span', score == null ? '—' : score.toFixed(1), 'score');
    if (Number.isFinite(score)) {
      const hue = 4 + 1.24 * score;
      button.style.setProperty('--market-fill', 'hsl(' + hue + ' 70% 93%)');
      button.style.setProperty('--market-accent', 'hsl(' + hue + ' 65% 28%)');
    }
    heading.append(marketText, scoreLabel);
    const tags = node('span', null, 'market-tags');
    for (const [term] of topTags(included, 4)) tags.append(node('span', '#' + term, 'pill hash'));
    const daily = node('span');
    showChange(daily, score, delta);
    button.append(heading, node('span', mood(score), 'meta'), daily, tags);
    button.disabled = !items.length;
    button.addEventListener('click', () => {
      marketPicker.value = marketPicker.value === market ? '' : market;
      el('news-scope').querySelector('input[value="' + (included.length ? 'ai' : 'other') + '"]').checked = true;
      refreshArticles();
      el('news').scrollIntoView({block: 'start'});
    });
    grid.append(button);
  }
}

function articleTitle(item) {
  return item.titleZh || item.title;
}

function renderArticles() {
  const selectedMarket = marketPicker.value;
  const aiOnly = el('news-scope').querySelector('input:checked').value === 'ai';
  const selected = [...el('labels').querySelectorAll('input:checked')].map(input => input.value);
  const words = query.value.normalize('NFKC').toLowerCase().trim().split(/\s+/)
    .map(word => word.replace(/^#+/, '')).filter(Boolean);
  const matched = records.filter(item => {
    const searchable = [articleTitle(item), item.title, item.summary, item.market, item.source, ...item.labels, ...item.tags].join(' ').normalize('NFKC').toLowerCase();
    return (!selectedMarket || item.market === selectedMarket)
      && ((item.rating?.r >= .3) === aiOnly)
      && (!selected.length || selected.some(label => item.labels.includes(label)))
      && words.every(word => searchable.includes(word));
  });
  const sort = el('sort').value;
  const timestamp = item => Date.parse(item.time) || 0;
  const byImpact = (a, b) => {
    if (sort === 'recent') return 0;
    if (!a.rating || !b.rating) return Number(Boolean(b.rating)) - Number(Boolean(a.rating));
    return (a.rating.s - b.rating.s) * (sort === 'low' ? 1 : -1);
  };
  const marketPriority = item => Number(coreMarkets.has(item.id.split('_')[0]));
  matched.sort((a, b) => (selectedMarket ? 0 : marketPriority(b) - marketPriority(a)) || byImpact(a, b)
    || timestamp(b) - timestamp(a) || a.id.localeCompare(b.id));
  const count = matched.length;
  const pages = Math.max(1, Math.ceil(count / pageSize));
  page = Math.min(page, pages);
  el('result-count').textContent = count + ' 則符合';
  el('page-number').textContent = page + ' / ' + pages;
  el('page-prev').disabled = page <= 1;
  el('page-next').disabled = page >= pages;
  const list = el('articles');
  list.replaceChildren();
  if (!count) list.append(node('p', '找不到符合的新聞。', 'empty'));
  for (const item of matched.slice((page - 1) * pageSize, page * pageSize)) {
    const article = node('article', null, 'article');
    const top = node('div', null, 'article-top');
    const heading = node('div');
    const title = node('h3');
    const link = node('a', articleTitle(item));
    link.href = item.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    title.append(link);
    heading.append(node('div', [item.market, item.source, item.time?.replace('T', ' ').replace('+08:00', '')].filter(Boolean).join(' · '), 'meta'), title);
    const rating = item.rating;
    const score = rating ? 50 * (1 + rating.s) : null;
    top.append(heading, node('span', score == null ? '待 LLM 評分' : score.toFixed(1) + ' / 100', 'score ' + tone(score)));
    const tags = node('div', null, 'tags');
    for (const label of item.labels) tags.append(node('span', label, 'pill'));
    for (const tag of item.tags) tags.append(node('span', '#' + tag, 'pill hash'));
    article.append(top, node('p', item.summary), tags);
    if (rating?.reason) {
      const assessment = node('aside', null, 'rating-assessment');
      assessment.append(node('strong', '情緒判定'), node('p', rating.reason));
      article.append(assessment);
    }
    list.append(article);
  }
  for (const button of document.querySelectorAll('.market[data-market]')) {
    button.setAttribute('aria-pressed', String(button.dataset.market === marketPicker.value));
  }
  el('clear-market').hidden = !marketPicker.value;
}

function refreshArticles() {
  page = 1;
  renderArticles();
}

function initializeDashboard() {
  const days = archive();
  records = days[dataDate];
  history = SentimentModel.compute(days);
  snapshot = history[dataDate];
  cancelAnimationFrame(trendFrame);
  trendDays = Object.entries(history).filter(([date, result]) => date <= dataDate && Number.isFinite(result.global))
    .map(([date, result]) => ({date, score: result.global}));
  trendStart = trendPosition = Math.max(0, trendDays.length - trendLimit);
  const otherMarkets = new Set(records.map(item => item.market));
  marketPicker.replaceChildren(new Option('全球市場', ''));
  for (const market of coreMarkets.values()) {
    marketPicker.add(new Option(market, market));
    otherMarkets.delete(market);
  }
  for (const market of otherMarkets) marketPicker.add(new Option(market, market));
  renderOverview();
  refreshArticles();
}

for (const category of categories) {
  const label = node('label');
  const check = node('input');
  check.type = 'checkbox';
  check.value = category;
  label.append(check, ' ' + category);
  el('labels').append(label);
}
for (const control of [marketPicker, el('sort'), el('labels'), el('news-scope')]) control.addEventListener('change', refreshArticles);
new ResizeObserver(drawTrend).observe(el('trend-line'));
el('trend-line').addEventListener('pointermove', inspectTrendPointer);
el('trend-line').addEventListener('pointerdown', inspectTrendPointer);
el('trend-line').addEventListener('pointerleave', event => {
  if (event.pointerType !== 'touch') selectTrendPoint(null);
});
el('trend-line').addEventListener('blur', () => selectTrendPoint(null));
el('trend-line').addEventListener('keydown', event => {
  if (event.key === 'Escape') selectTrendPoint(null);
  const offset = {ArrowLeft: -1, ArrowRight: 1}[event.key];
  if (!offset || !trendPoints.length) return;
  event.preventDefault();
  const first = trendPoints[0].index;
  const last = trendPoints.at(-1).index;
  selectTrendPoint(activeTrendPoint == null ? (offset > 0 ? first : last) :
    Math.max(first, Math.min(last, activeTrendPoint + offset)));
});
el('trend-prev').addEventListener('click', () => moveTrend(-10));
el('trend-next').addEventListener('click', () => moveTrend(10));
query.addEventListener('input', refreshArticles);
el('clear-market').addEventListener('click', () => {marketPicker.value = ''; refreshArticles();});
for (const [id, offset] of [['page-prev', -1], ['page-next', 1]]) el(id).addEventListener('click', () => {
  page += offset;
  renderArticles();
  el('articles').scrollIntoView({block: 'start'});
});
const updateTime = el('updated-at');
const updateStamp = window.NEWS_ARCHIVE.updatedAt;
if (updateStamp) {
  updateTime.dateTime = updateStamp;
  updateTime.textContent = taipeiDateTime(updateStamp);
}
initializeDashboard();
