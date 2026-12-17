'use strict';

const $ = selector => document.querySelector(selector);
const stage = $('#stage');
const idField = $('#participant');
const progress = $('#progress');
const icon = name => `<svg aria-hidden="true"><use href="#${name}"/></svg>`;
const pct = value => (value * 100).toFixed(1) + '%';

const example = '01100110' + '11011011' + '00100100' + '10111101' +
                '10000001' + '01100110' + '01011010' + '11000011';
function newId() {
  idField.value = 'P-' + crypto.getRandomValues(new Uint32Array(1))[0].toString(16).padStart(8,'0').toUpperCase();
}
$('#generate').onclick = newId;
newId();

let session, historyRows, phase, sets, calibration, attempt, activeSet, unsaved;
let t;
function selectLanguage(language) {
  document.documentElement.lang = language;
  t = translations[language];
  for (const node of document.querySelectorAll('[data-text]')) node.textContent = t[node.dataset.text];
  for (const button of document.querySelectorAll('#language button')) {
    button.setAttribute('aria-pressed', String(button.lang === language));
  }
  idField.title = t.idRule;
  $('#generate').title = t.generate;
  $('#generate').setAttribute('aria-label', t.generate);
}
for (const button of document.querySelectorAll('#language button')) {
  button.onclick = () => selectLanguage(button.lang);
}
selectLanguage('en');

function screen(html) {
  stage.innerHTML = html;
  stage.focus({preventScroll:true});
}
function explain(title, body, button, next) {
  screen(`<div class="eyebrow">${t[phase]}</div><h2>${title}</h2><div class="instructions">${body}</div>
    <button class="primary">${button} ${icon('arrow')}</button>`);
  $('#stage button.primary').onclick = next;
}

function start(mode) {
  const now = new Date();
  session = {version:'1.2', language:document.documentElement.lang, participant_id:idField.value, mode, started_utc:now.toISOString(),
    session_id:now.getTime().toString(36) + '-' + crypto.getRandomValues(new Uint32Array(1))[0].toString(36)};
  historyRows = [];
  attempt = 0;
  calibration = null;
  unsaved = mode === 'standard';
  $('#guide').open = false;
  $('#home').hidden = true;
  stage.hidden = progress.hidden = false;
  document.body.classList.add('running');
  window.scrollTo(0, 0);
  intro(mode === 'demo' ? 'demo' : 'memory');
}
$('form').onsubmit = event => {event.preventDefault(); start('standard')};
$('#demo').onclick = () => {
  if (!idField.value) newId();
  if ($('form').reportValidity()) start('demo');
};

function grid(positions, recall = false) {
  const cells = Array.from({length:16}, (_, i) => {
    const selected = positions.indexOf(i + 1);
    if (!recall) return `<i class="${selected >= 0 ? 'red' : ''}"></i>`;
    return `<button aria-label="${t.cell(Math.floor(i/4)+1, i%4+1)}"></button>`;
  });
  return `<div class="board">${cells.join('')}</div>`;
}
function matrix(bits, clickable = false) {
  const cells = [...bits].map(bit => `<i class="${bit === '1' ? 'black' : ''}"></i>`).join('');
  return clickable ? `<button class="board pattern" aria-label="${t.decided}">${cells}</button>`
                   : `<div class="board pattern">${cells}</div>`;
}
function intro(next) {
  phase = next;
  progress.textContent = 'Symmetry Span';
  sets = plan(phase);
  const begin = () => runSet(0);
  if (phase === 'symmetry') attempt++;
  const examples = {
    memory: [[grid([3]), t.first], [grid([10]), t.second]],
    symmetry: [[matrix(example), t.yesExample], [matrix('01101010'+example.slice(8)), t.noExample]],
    demo: [[matrix(example), t.demoPattern], [grid([7]), t.demoGrid]]
  }[phase];
  const illustration = examples ? `<div class="examples">${examples.map(([image,label]) =>
    `<div>${image}${label}</div>`).join('')}</div>` : '';
  const note = phase === 'test' || phase === 'demo' ? 'small' : 'p';
  const last = t[phase + '3'];
  explain(t[phase + 'Title'], `
    <p>${t[phase + '1']}</p>${illustration}
    <p>${t[phase + '2']}</p>
    ${last ? `<${note}>${last}</${note}>` : ''}`, t[phase + 'Start'], begin);
}

// Schedule changes on display frames. Durations are browser estimates.
function frame() {
  return new Promise(resolve => requestAnimationFrame(() => resolve(performance.now())));
}
async function waitFrom(start, ms) {
  let now;
  do { now = await frame() } while (now - start < ms);
  return now;
}
async function gap(ms) {
  screen('');
  return waitFrom(performance.now(), ms);
}
// Resolve each screen once. A late click is a timeout even if the timer was delayed.
function timedClick(selector, limit) {
  const buttons = [...document.querySelectorAll(selector)];
  const onset = performance.now();
  return new Promise(resolve => {
    let timer;
    function finish(index) {
      const elapsed = performance.now() - onset;
      if (index == null && elapsed < limit) {
        timer = setTimeout(finish, limit - elapsed);
        return;
      }
      clearTimeout(timer);
      buttons.forEach(button => button.onclick = null);
      resolve({elapsed, index:limit != null && elapsed >= limit ? null : index});
    }
    buttons.forEach((button, index) => button.onclick = () => finish(index));
    if (limit != null) timer = setTimeout(finish, limit);
  });
}

async function judge(item) {
  screen(`<div class="stimulus"><div>${t.question}</div>${matrix(item.pattern, true)}
    <small>${t.decide}</small></div>`);
  const decision = await timedClick('#stage .pattern', calibration?.limit_ms);
  item.pattern_ms = decision.elapsed;
  if (decision.index == null) {
    item.outcome = 'timeout';
    item.timeout_stage = 'decision';
    return;
  }
  item.decision_ms = decision.elapsed;
  screen(`<div class="prompt">${t.choice}</div>
    <div class="actions choice"><button>${t.yes}</button><button>${t.no}</button></div>`);
  const choice = await timedClick('.choice button', calibration?.choice_limit_ms);
  item.choice_display_ms = choice.elapsed;
  if (choice.index == null) {
    item.outcome = 'timeout';
    item.timeout_stage = 'choice';
    return;
  }
  item.response = choice.index === 0;
  item.choice_ms = choice.elapsed;
  item.outcome = item.response === item.symmetric ? 'correct' : 'incorrect';
}

async function runSet(index) {
  const rows = sets[index];
  activeSet = rows;
  // Keep the header space fixed and the stimulus free of changing progress cues.
  progress.replaceChildren();
  for (const row of rows) {
    row.attempt = phase === 'symmetry' ? attempt : 1;
    row.interrupted = false;
  }
  await gap(400);
  for (const item of rows) {
    if (item.pattern) await judge(item);
    if (item.target) {
      if (item.pattern || item.serial > 1) await gap(200);
      screen(`<div class="stimulus"><div>${t.remember}</div>${grid([item.target])}<div></div></div>`);
      const start = performance.now();
      item.square_ms = (await waitFrom(start, 650)) - start;
      screen('');
    }
  }
  if (phase === 'symmetry') {
    const item = rows[0];
    activeSet = null;
    historyRows.push(item);
    progress.textContent = t.patternCount(index+1, sets.length);
    screen(`<h2>${item.outcome === 'correct' ? t.correct : t.incorrect}</h2>
      <p>${item.symmetric ? t.was : t.wasNot}</p>`);
    await waitFrom(performance.now(), 900);
    if (index + 1 < sets.length) return runSet(index+1);
    calibration = calibrate(sets.flat());
    if (!calibration) {
      progress.textContent = '';
      explain(t.retryTitle, `<p>${t.retry}</p>`, t.review, () => intro('symmetry'));
    } else intro('combined');
  } else recall(rows, index);
}

function recall(rows, index) {
  screen(`<div class="recall"><div class="prompt">${t.recall}</div>
    ${grid([],true)}<div><small aria-live="polite" id="count"></small>
    <div class="actions"><button id="blank">${t.blank}</button><button id="undo">${t.undo}</button>
    <button id="submit" class="primary">${t.submit} ${icon('arrow')}</button></div></div></div>`);
  const start = performance.now();
  const entries = [];
  const cells = [...document.querySelectorAll('.board button')];
  function update() {
    const full = entries.length === rows.length;
    cells.forEach((cell, i) => {
      const order = entries.findIndex(e => e.recalled === i+1);
      cell.disabled = order >= 0 || full;
      cell.classList.toggle('red', order >= 0);
      cell.textContent = order >= 0 ? order+1 : '';
    });
    $('#count').textContent = t.count(entries.length, rows.length, entries.filter(e => !e.recalled).length);
    $('#blank').disabled = full;
    $('#undo').disabled = !entries.length;
    $('#submit').disabled = !full;
  }
  function add(recalled) {
    entries.push({recalled, recall_ms:performance.now() - start});
    update();
  }
  cells.forEach((cell, i) => cell.onclick = () => add(i + 1));
  $('#blank').onclick = () => add(0);
  $('#undo').onclick = () => {entries.pop(); update()};
  $('#submit').onclick = () => {
    const submit_ms = performance.now() - start;
    rows.forEach((row, i) => Object.assign(row, entries[i], {submit_ms,
      recall_correct:row.target === entries[i].recalled}));
    activeSet = null;
    historyRows.push(...rows);
    const last = index === sets.length - 1;
    const files = last && (phase === 'test' || phase === 'demo') ? exportResults() : null;
    if (phase === 'demo') return results(files);
    const current = score(rows);
    const cumulative = score(sets.slice(0,index + 1).flat());
    const done = index + 1;
    const completed = t.setCount(done, sets.length);
    if (phase === 'test') {
      progress.innerHTML = `<span>${t.block(rows[0].block)} · ${completed} (${Math.round(100*done/sets.length)}%)</span>
        <progress value="${done}" max="${sets.length}" aria-label="${completed}"></progress>`;
    } else progress.textContent = completed;
    const feedback = `<p>${t.locations} <b>${current.partial} / ${rows.length}</b></p>` +
      (current.judgments ? `<p>${t.judgments} <b>${current.judgments-current.errors} / ${current.judgments}</b>
       · ${t.timeouts} <b>${t.timeoutCounts(current.decision_timeouts, current.choice_timeouts)}</b></p>
       <p>${t.accuracy} <b>${pct(cumulative.accuracy)}</b> · ${t.goal}</p>` : '');
    const notice = files ? `<small>${files.notice}</small>` : '';
    explain(t.complete, feedback + notice, last ? (phase === 'test' ? t.results : t.proceed) : t.next, () => {
      if (!last) return runSet(index+1);
      if (phase === 'test') return results(files);
      intro(phase === 'memory' ? 'symmetry' : 'test');
    });
  };
  update();
}

function download(name, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  try {
    a.click();
  } finally {
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
}

function exportResults() {
  const ended = new Date();
  const summary = {...session, ended_utc:ended.toISOString(), ...calibration, ...score(sets.flat()),
    interrupted_sets:sets.filter(set => set[0].interrupted).length};
  const trials = historyRows.map(row => {
    const timed = row.phase === 'combined' || row.phase === 'test';
    return {...session, deadline_ms:timed ? calibration.limit_ms : null,
      choice_deadline_ms:timed ? calibration.choice_limit_ms : null,
      timeout_stage:null, ...row, pattern:row.pattern ? 'b' + row.pattern : null};
  });
  const base = `symmetry_${session.mode}_${session.participant_id}_${session.session_id}`;
  const files = Object.entries({summary:[summary], trials}).map(([key,rows]) =>
    ({key, name:`${base}_${key}.csv`, content:'\ufeff' + csv(rows)}));
  function saveZip() {
    try {
      download(base + '.zip', csvArchive(files, ended));
      return t.save;
    } catch {
      return t.failed;
    }
  }
  return {summary, files, saveZip, notice:saveZip()};
}

function results({summary, files, saveZip, notice}) {
  progress.textContent = 'Symmetry Span';
  const demo = phase === 'demo';
  const totals = summary;
  const metrics = [
    [t.partial, `${totals.partial} / ${totals.locations}`],
    [t.absolute, `${totals.absolute} / ${totals.locations}`],
    [t.symmetryAccuracy,pct(totals.accuracy)],
    [t.errors,totals.errors],[t.timeouts,t.timeoutCounts(totals.decision_timeouts, totals.choice_timeouts)],[t.incorrectResponses,totals.incorrect]
  ];
  screen(`<div class="eyebrow">${demo ? t.demoOnly : t.test} · <b id="result-id"></b></div>
    <h2>${demo ? t.demoEnd : t.end}</h2>
    <dl>${metrics.map(([k,v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>
    ${summary.interrupted_sets ? `<small class="warn">${t.warning}</small>` : ''}
    <small role="status" id="download-status">${notice}</small>
    <div class="actions downloads"><button id="archive" class="primary">${icon('save')} ${t.archive}</button>
    <button id="summary">${t.summary}</button><button id="trials">${t.trials}</button></div>
    <button class="plain" id="back">${t.back}</button>`);
  $('#result-id').textContent = session.participant_id;
  $('#archive').onclick = () => $('#download-status').textContent = saveZip();
  for (const file of files) {
    $('#' + file.key).onclick = () => {
      try {
        download(file.name, new Blob([file.content], {type:'text/csv;charset=utf-8'}));
        $('#download-status').textContent = t.checkCsv;
      } catch {
        $('#download-status').textContent = t.csvFailed;
      }
    };
  }
  $('#back').onclick = () => {
    if (unsaved && !confirm(t.leave)) return;
    unsaved = false;
    if (!demo) {
      newId();
      selectLanguage('en');
    }
    historyRows = sets = session = calibration = null;
    stage.innerHTML = '';
    stage.hidden = progress.hidden = true;
    $('#home').hidden = false;
    document.body.classList.remove('running');
  };
}
function flagInterruption() {
  if (activeSet) activeSet.forEach(row => row.interrupted = true);
}
window.addEventListener('blur', flagInterruption);
document.addEventListener('visibilitychange', flagInterruption);
window.addEventListener('beforeunload', event => {
  if (unsaved) {
    event.preventDefault();
    event.returnValue = true;
  }
});
