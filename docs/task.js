'use strict';

function shuffled(items) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function pattern(symmetric) {
  // Equal black area in each half. Swap two black/white pairs on one side.
  const left = shuffled(Array.from({length:32}, (_, i) => Number(i < 16)));
  const right = left.slice();
  if (!symmetric) {
    for (const color of [0, 1]) {
      const choices = left.flatMap((value, i) => value === color ? [i] : []);
      for (const i of shuffled(choices).slice(0, 2)) right[i] = 1 - color;
    }
  }
  let bits = '';
  for (let i = 0; i < 32; i += 4) {
    bits += left.slice(i, i + 4).join('') + right.slice(i, i + 4).reverse().join('');
  }
  return bits;
}

function plan(phase) {
  const sizes = {
    memory: [2, 2, 3, 3],
    symmetry: Array(15).fill(1),
    combined: [2, 2, 2],
    test: Array.from({length:3}, () => shuffled([2, 3, 4, 5])).flat(),
    demo: [2]
  }[phase];
  const total = sizes.reduce((a, b) => a + b);
  const flags = shuffled(Array.from({length:total}, (_, i) => i < Math.round(total / 2)));
  return sizes.map((size, index) => {
    const locations = shuffled(Array.from({length:16}, (_, i) => i + 1));
    return Array.from({length:size}, (_, i) => {
      const item = {phase, block:phase === 'test' ? Math.floor(index / 4) + 1 : 0,
        set:index + 1, size, serial:i + 1};
      if (phase !== 'symmetry') item.target = locations[i];
      if (phase !== 'memory') {
        item.symmetric = flags.pop();
        item.pattern = pattern(item.symmetric);
      }
      return item;
    });
  });
}

function timingStats(times) {
  const mean = times.reduce((a, b) => a + b) / times.length;
  const sd = Math.sqrt(times.reduce((a, t) => a + (t - mean) ** 2, 0) / (times.length - 1));
  return {mean, sd, limit:mean + 2.5 * sd};
}

function calibrate(practice) {
  const valid = practice.filter(x => x.outcome === 'correct' && !x.interrupted &&
    Number.isFinite(x.decision_ms) && x.decision_ms > 0 &&
    Number.isFinite(x.choice_ms) && x.choice_ms > 0);
  if (valid.length < 2) return null;
  const decision = timingStats(valid.map(x => x.decision_ms));
  const choice = timingStats(valid.map(x => x.choice_ms));
  return {calibration_n:valid.length, mean_ms:decision.mean, sd_ms:decision.sd, limit_ms:decision.limit,
    choice_mean_ms:choice.mean, choice_sd_ms:choice.sd, choice_limit_ms:choice.limit};
}

function score(items) {
  const memory = items.filter(x => x.target != null);
  const partial = memory.filter(x => x.target === x.recalled).length;
  const missed = new Set(memory.filter(x => x.target !== x.recalled).map(x => x.set));
  const absolute = memory.filter(x => !missed.has(x.set)).length;
  const judgments = items.filter(x => x.outcome);
  const expired = judgments.filter(x => x.outcome === 'timeout');
  const timeouts = expired.length;
  const choice_timeouts = expired.filter(x => x.timeout_stage === 'choice').length;
  const decision_timeouts = timeouts - choice_timeouts;
  const incorrect = judgments.filter(x => x.outcome === 'incorrect').length;
  const errors = timeouts + incorrect;
  const accuracy = judgments.length ? (judgments.length - errors) / judgments.length : null;
  return {partial, absolute, locations:memory.length, judgments:judgments.length,
    errors, timeouts, decision_timeouts, choice_timeouts, incorrect, accuracy,
    below_85:accuracy == null ? null : accuracy < .85};
}

function csv(rows) {
  const keys = [...new Set(rows.flatMap(Object.keys))];
  function quote(value) {
    return '"' + String(value ?? '').replaceAll('"', '""') + '"';
  }
  return [keys.join(','), ...rows.map(row => keys.map(k => quote(row[k])).join(','))].join('\r\n') + '\r\n';
}

if (typeof module !== 'undefined') module.exports = {plan, calibrate, score, csv};
