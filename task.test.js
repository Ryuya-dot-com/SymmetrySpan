const test = require('node:test');
const assert = require('node:assert/strict');
const {plan, calibrate, score, csv} = require('./docs/task.js');

test('Practice, demo and test counts', () => {
  assert.deepEqual(plan('memory').map(set => set.length), [2, 2, 3, 3]);
  assert.equal(plan('symmetry').flat().length, 15);
  assert.deepEqual(plan('combined').map(set => set.length), [2, 2, 2]);
  assert.deepEqual(plan('demo').map(set => set.length), [2]);
});

test('Block balance, locations and symmetry computed independently of generator', () => {
  for (let pass = 0; pass < 50; pass++) {
    const sets = plan('test');
    for (const block of [1, 2, 3]) {
      const sizes = sets.filter(s => s[0].block === block).map(s => s.length);
      assert.deepEqual(sizes.sort(), [2, 3, 4, 5]);
    }
    assert.equal(sets.flat().filter(x => x.symmetric).length, 21);
    for (const set of sets) {
      assert.equal(new Set(set.map(x => x.target)).size, set.length);
      for (const item of set) {
        assert.ok(item.target >= 1 && item.target <= 16);
        assert.match(item.pattern, /^[01]{64}$/);
        assert.equal(item.pattern.split('1').length - 1, 32);
        const mismatch = item.pattern.split('').filter((bit,i) => item.pattern[i ^ 7] !== bit);
        assert.equal(mismatch.length, item.symmetric ? 0 : 8);
      }
    }
  }
});

test('Blanks preserve serial position. Processing errors do not remove correct memories', () => {
  const rows = [2, 3, 4, 7, 8].map((target, i) => ({
    target, recalled:[2, 0, 4, 7, 8][i], set:i < 3 ? 1 : 2,
    outcome:['timeout', 'incorrect','correct','correct','correct'][i]
  }));
  assert.deepEqual(score(rows), {absolute:2, partial:4, locations:5, judgments:5, errors:2,
    timeouts:1, decision_timeouts:1, choice_timeouts:0, incorrect:1, accuracy:.6, below_85:true});
  assert.equal(score(rows.map(r => ({...r, recalled:r.target}))).absolute, 5);
  assert.equal(score(Array.from({length:20}, (_, i) => ({outcome:i < 3 ? 'timeout':'correct'}))).below_85, false);
});

test('Correct, uninterrupted decisions only, with sample standard deviation', () => {
  const rows = [900, 1000, 1100].map((decision_ms, i) =>
    ({decision_ms, choice_ms:400 + 50*i, outcome:'correct'}));
  rows.push({decision_ms:300, choice_ms:200, outcome:'incorrect'}, {decision_ms:1e4, choice_ms:1e4, outcome:'correct', interrupted:true});
  assert.deepEqual(calibrate(rows), {calibration_n:3, mean_ms:1000, sd_ms:100, limit_ms:1250,
    choice_mean_ms:450, choice_sd_ms:50, choice_limit_ms:575});
  assert.equal(calibrate(rows.slice(2)), null);
});

test('Export includes columns that first appear after practice and retains false and blank', () => {
  assert.equal(csv([{a:0}, {b:false, a:'a"b'}]), 'a,b\r\n"0",""\r\n"a""b","false"\r\n');
});

test('Both languages cover the same instructions, controls and progress messages', () => {
  const fs = require('node:fs');
  const vm = require('node:vm');
  const script = fs.readFileSync('./docs/strings.js', 'utf8');
  const {en, ja} = vm.runInNewContext(script + '\ntranslations');
  assert.deepEqual(Object.keys(ja).sort(), Object.keys(en).sort());
  const home = fs.readFileSync('./docs/index.html', 'utf8');
  for (const lang of [en, ja]) {
    for (const [, key] of home.matchAll(/data-text="(.+?)"/g)) assert.ok(lang[key], key);
    for (const phase of ['memory','symmetry','combined','test','demo']) {
      for (const suffix of ['', 'Title', '1', '2', 'Start']) assert.ok(lang[phase + suffix]);
    }
    assert.match(lang.setCount(4, 12), /4/);
    assert.match(lang.setCount(4, 12), /12/);
  }
});

test('85% processing flag changes between 35 and 36 of 42, with recall scored separately', () => {
  const items = plan('test').flat();
  for (const correct of [35,36]) {
    const totals = score(items.map((item,i) => ({...item, recalled:item.target,
      outcome:i < correct ? 'correct' : 'timeout'})));
    assert.equal(totals.below_85, correct === 35);
    assert.equal(totals.partial, 42);
    assert.equal(totals.absolute, 42);
  }
});

test('One timeout per missed judgment, even with separate clocks', () => {
  const totals = score([
    {outcome:'timeout', timeout_stage:'decision'},
    {outcome:'timeout', timeout_stage:'choice'},
    {outcome:'incorrect'}, {outcome:'correct'}
  ]);
  assert.equal(totals.choice_timeouts, 1);
  assert.equal(totals.decision_timeouts, 1);
  assert.equal(totals.timeouts, 2);
  assert.equal(totals.errors, 3);
  assert.equal(totals.accuracy, 0.25);
});

test('Automatic ZIP stores both original CSVs with byte offsets and checksums', async () => {
  const {csvArchive} = require('./docs/archive.js');
  const {crc32} = require('node:zlib');
  const files = [{name:'summary.csv', content:'\ufeffpartial\r\n41\r\n'},
    {name:'trials.csv', content:'\ufeff位置\r\n1\r\n'}];
  const bytes = Buffer.from(await csvArchive(files, new Date()).arrayBuffer());
  const end = bytes.length - 22;
  assert.equal(bytes.readUInt32LE(end), 0x06054b50);
  assert.equal(bytes.readUInt16LE(end + 10), 2);
  let dir = bytes.readUInt32LE(end + 16);
  for (const {name,content} of files) {
    assert.equal(bytes.readUInt32LE(dir), 0x02014b50);
    const pos = bytes.readUInt32LE(dir + 42);
    assert.equal(bytes.readUInt32LE(pos), 0x04034b50);
    const n = bytes.readUInt16LE(pos + 26);
    assert.equal(bytes.toString('utf8',pos+30,pos+30+n),name);
    assert.equal(bytes.toString('utf8',dir+46,dir+46+n),name);
    const start = pos + 30 + n;
    assert.equal(bytes.toString('utf8',start,start + bytes.readUInt32LE(pos+18)),content);
    if (crc32) assert.equal(bytes.readUInt32LE(dir+16),crc32(content));
    dir += 46 + n;
  }
  assert.equal(dir, end);
});
