'use strict';
const SentimentModel = (() => {
  const dayMs = 86400000;
  const halfLife = 24;
  const shrinkage = 1.5;
  const historyDays = 90;
  const coreMarkets = new Set(['US', 'TW', 'KR', 'CN', 'JP']);

  function normal(score) {
    const x = Math.abs(score);
    const t = 1 / (1 + .2316419 * x);
    const tail = Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI)
      * t * (.31938153 + t * (-.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
    return 100 * (score >= 0 ? 1 - tail : tail);
  }

  function dateBefore(date, days) {
    return new Date(Date.parse(date + 'T00:00:00Z') - days * dayMs).toISOString().slice(0, 10);
  }

  function publishTime(article, date) {
    const time = /^\d{4}-\d{2}-\d{2}T/.test(article.time || '') ? Date.parse(article.time) : NaN;
    return Number.isFinite(time) ? time : Date.parse(date + 'T12:00:00+08:00');
  }

  function articleWeight(article, date, cutoff) {
    const age = (cutoff - publishTime(article, date)) / 3600000;
    return article.rating && article.rating.r >= .3 && age >= 0
      ? article.rating.r * article.rating.q * 2 ** (-age / halfLife) : 0;
  }

  function percentile(value, history, sigma) {
    if (history.length >= historyDays) {
      return {value: 100 * history.filter(x => x < value).length / historyDays, cold: false};
    }
    return {value: normal(value / sigma), cold: true};
  }

  function compute(days, now = Date.now()) {
    const dates = Object.keys(days).sort();
    const raw = new Map();
    const ema = new Map();
    const result = {};
    for (const date of dates) {
      const cutoff = Math.min(now, Date.parse(date + 'T23:59:59.999+08:00'));
      const groups = new Map();
      for (const article of days[date]) {
        const code = article.id.split('_')[0];
        if (!groups.has(code)) groups.set(code, {market: article.market, code, items: []});
        groups.get(code).items.push(article);
      }
      const all = [...groups.values()].map(group => {
        let sum = 0, weighted = 0, relevance = 0;
        const included = [];
        for (const item of group.items) {
          const weight = articleWeight(item, date, cutoff);
          if (!weight) continue;
          included.push(item);
          sum += weight;
          weighted += weight * item.rating.s;
          relevance += item.rating.r;
        }
        return {...group, included, relevance, weightSum: sum, N: sum > 0 ? weighted / (sum + shrinkage) : null,
          complete: group.items.every(item => item.rating)};
      });
      raw.set(date, new Map(all.map(group => [group.code, group])));
      for (const group of all) {
        const last30 = Array.from({length: 30}, (_, i) => raw.get(dateBefore(date, i + 1))?.get(group.code));
        if (group.complete && last30.every(past => past?.complete)) {
          const baseline = last30.reduce((sum, past) => sum + past.relevance, 0) / 30;
          if (baseline > 0 && group.relevance > 0) group.A = Math.log(group.relevance / baseline);
        }
        const last90 = Array.from({length: historyDays}, (_, i) => raw.get(dateBefore(date, i + 1))?.get(group.code));
        if (group.N == null) continue;
        const n = percentile(group.N, last90.map(past => past?.N).filter(Number.isFinite), .25);
        const a = group.A == null ? null : percentile(group.A, last90.map(past => past?.A).filter(Number.isFinite), .5);
        group.n = n;
        group.a = a;
        group.rawScore = a ? .7 * n.value + .3 * a.value : n.value;
        group.score = ema.has(group.code) ? .3 * group.rawScore + .7 * ema.get(group.code) : group.rawScore;
        ema.set(group.code, group.score);
      }
      const eligible = all.filter(group => Number.isFinite(group.score));
      const importance = group => coreMarkets.has(group.code) ? 2 : 1;
      const totalWeight = eligible.reduce((sum, group) => sum + importance(group), 0);
      const global = totalWeight
        ? eligible.reduce((sum, group) => sum + group.score * importance(group), 0) / totalWeight : null;
      result[date] = {groups: all, global, cutoff, included: eligible.flatMap(group => group.included),
        globalCold: eligible.some(group => group.n.cold || !group.a || group.a.cold)};
    }
    return result;
  }

  function mood(score) {
    if (!Number.isFinite(score)) return '無足夠 AI 新聞';
    if (score < 20) return '極度恐慌';
    if (score < 40) return '恐慌';
    if (score < 60) return '中性';
    if (score < 80) return '貪婪';
    return '極度貪婪';
  }

  return {compute, mood, articleWeight};
})();
if (typeof module !== 'undefined') module.exports = SentimentModel;

