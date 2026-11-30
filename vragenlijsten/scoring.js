/*
 * Scoring van de vragenlijsten. Bootst de formules uit de originele Excel-bestanden exact na.
 * Werkt in de browser (window.VLScoring) en in Netlify Functions (require).
 *
 * YSQ ("Tabellen"/"Scores"): gemiddelde per schema (AVERAGE), aantal >= afkapgrens,
 *   percentage = aantal / vragen in schema; totaal = som aantallen, gemiddelde van de
 *   16 percentages en gemiddelde van de 16 gemiddelden; histogram per antwoord 1..6.
 * SMI ("Invoer"): gemiddelde = som / n, genormaliseerd = (som - n) / 5n,
 *   aantal 5 of 6, percentage = aantal / n; totaal = som aantallen / 118.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory()
  else root.VLScoring = factory()
})(typeof self !== 'undefined' ? self : this, function () {
  function isValidAnswer(v) { return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 6 }
  function avg(xs) { return xs.length ? xs.reduce(function (a, b) { return a + b }, 0) / xs.length : null }

  function score(q, answers, ysqCutoff) {
    var get = function (n) { var v = answers[n] !== undefined ? answers[n] : answers[String(n)]; return isValidAnswer(v) ? v : null }
    var isYsq = q.scoring.type === 'ysq'
    var cutoff = isYsq ? (ysqCutoff != null ? ysqCutoff : q.scoring.defaultCutoff) : 5
    var high = function (v) { return v === null ? false : (isYsq ? v >= cutoff : (v === 5 || v === 6)) }

    var scales = q.scales.map(function (s) {
      var vals = s.items.map(get)
      var given = vals.filter(function (v) { return v !== null })
      var n = s.items.length
      var sum = given.reduce(function (a, b) { return a + b }, 0)
      var highCount = vals.filter(high).length
      return {
        key: s.key, name: s.name, positive: !!s.positive, itemCount: n, answered: given.length,
        mean: isYsq ? avg(given) : (given.length ? sum / n : null),
        normalized: isYsq ? null : (given.length ? (sum - n) / (5 * n) : null),
        highCount: highCount, highPct: highCount / n,
        items: s.items.map(function (it, i) { return { n: it, value: vals[i], high: high(vals[i]) } }),
      }
    })

    var all = q.items.map(function (i) { return get(i.n) }).filter(function (v) { return v !== null })
    var counts = [1, 2, 3, 4, 5, 6].map(function (v) { return all.filter(function (x) { return x === v }).length })
    var totalCounted = counts.reduce(function (a, b) { return a + b }, 0)
    var totalHigh = scales.reduce(function (a, s) { return a + s.highCount }, 0)
    var means = scales.map(function (s) { return s.mean }).filter(function (m) { return m !== null })

    return {
      type: isYsq ? 'ysq' : 'smi', cutoff: cutoff, scales: scales,
      totals: {
        highCount: totalHigh,
        highPct: isYsq ? (avg(scales.map(function (s) { return s.highPct })) || 0) : totalHigh / q.items.length,
        meanOfMeans: avg(means),
        overallMean: avg(all),
      },
      histogram: counts.map(function (c, i) { return { value: i + 1, count: c, pct: totalCounted ? c / totalCounted : 0 } }),
      answeredCount: all.length, itemCount: q.items.length,
    }
  }

  return { score: score, isValidAnswer: isValidAnswer }
})
