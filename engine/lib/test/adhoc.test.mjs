// Ad hoc direct change (lib/adhoc.mjs): strict request format, ids of the day and the
// check of the DONE entry.
import './develop-base.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseAdhocRequests,
  nextAdhocId,
  doneHasEntry,
  adhocHeadline,
  ADHOC_MAX_CHARS,
  ADHOC_MAX_REQUESTS,
} from '../adhoc.mjs';

const block = (text) => `exec --adhoc-task\n${text}\nend exec;`;

test('one block gives one request, text kept as written', () => {
  const r = parseAdhocRequests(block('Rename the "Entregas" menu label to "Delivery".\nOnly the tenant panel.'));
  assert.deepEqual(r, {
    ok: true,
    requests: ['Rename the "Entregas" menu label to "Delivery".\nOnly the tenant panel.'],
  });
});

test('surrounding blank lines, CRLF and indented markers are accepted', () => {
  const r = parseAdhocRequests('\r\n\r\n  exec --adhoc-task  \r\n\r\n  Fix the typo.\r\n\r\n  end exec;  \r\n\r\n');
  assert.equal(r.ok, true);
  assert.deepEqual(r.requests, ['  Fix the typo.']);
});

test('several blocks run in order', () => {
  const r = parseAdhocRequests(`${block('first')}\n\n${block('second')}`);
  assert.deepEqual(r, { ok: true, requests: ['first', 'second'] });
});

test('anything but the exact markers is refused', () => {
  const bad = [
    ['', /no "exec --adhoc-task" block found/],
    ['just change the label', /line 1: text outside/],
    [`note\n${block('x')}`, /line 1: text outside/],
    [`${block('x')}\ntrailing`, /line 4: text outside/],
    ['exec --adhoc-task\nx', /not closed/],
    ['exec --adhoc-task\nx\nend exec', /not closed/],
    ['Exec --adhoc-task\nx\nend exec;', /text outside/],
    ['exec --adhoc-task\n\nend exec;', /no text of the change/],
    ['exec --adhoc-task\nexec --adhoc-task\nx\nend exec;', /inside the block opened at line 1/],
    ['end exec;', /text outside/],
  ];
  for (const [text, why] of bad) {
    const r = parseAdhocRequests(text);
    assert.equal(r.ok, false, JSON.stringify(text));
    assert.match(r.error, why, JSON.stringify(text));
  }
});

test('size limits: a long request or too many blocks are refused', () => {
  const long = parseAdhocRequests(block('x'.repeat(ADHOC_MAX_CHARS + 1)));
  assert.equal(long.ok, false);
  assert.match(long.error, /belongs in the backlog/);
  assert.equal(parseAdhocRequests(block('x'.repeat(ADHOC_MAX_CHARS))).ok, true);
  const many = Array.from({ length: ADHOC_MAX_REQUESTS + 1 }, (_, i) => block(`c${i}`)).join('\n');
  assert.match(parseAdhocRequests(many).error, /max 5 per run/);
});

test('ids count up inside the day and ignore other days', () => {
  assert.equal(nextAdhocId([], '20261031'), 'T-ADHOC-20261031-1');
  assert.equal(
    nextAdhocId(['### [T-ADHOC-20261031-1] a', 'branch chore/T-ADHOC-20261031-3', '### [T-ADHOC-20261030-9] b'], '20261031'),
    'T-ADHOC-20261031-4'
  );
  assert.equal(nextAdhocId(['T-ADHOC-20261030-2'], '20261031'), 'T-ADHOC-20261031-1');
  assert.equal(nextAdhocId([undefined, null, 5], '20261031'), 'T-ADHOC-20261031-1');
});

test('doneHasEntry matches the entry heading only', () => {
  const done = '# DONE\n---\n### [T-ADHOC-20261031-1] Rename the label\n- completed: x\n';
  assert.equal(doneHasEntry(done, 'T-ADHOC-20261031-1'), true);
  assert.equal(doneHasEntry(done, 'T-ADHOC-20261031-2'), false);
  assert.equal(doneHasEntry('mention of T-ADHOC-20261031-1 in prose', 'T-ADHOC-20261031-1'), false);
  assert.equal(doneHasEntry('### [T-ADHOC-20261031-1]', 'T-ADHOC-20261031-1'), false, 'a title is required');
  assert.equal(doneHasEntry(done, 'T.ADHOC-20261031-1'), false, 'the id is literal, not a pattern');
});

test('headline is the first line, short', () => {
  assert.equal(adhocHeadline('\n  Change   the label\nmore'), 'Change the label');
  assert.equal(adhocHeadline('x'.repeat(200)).length, 80);
  assert.equal(adhocHeadline(''), '');
});

test('doneHasEntry accepts both DONE heading styles and no prefix match', () => {
  const done = '# DONE\n### [T-A] Title\n### T-SELLER-1 - Seller thing\n';
  assert.equal(doneHasEntry(done, 'T-A'), true);
  assert.equal(doneHasEntry(done, 'T-SELLER-1'), true, '### T-ID - Title');
  assert.equal(doneHasEntry(done, 'T-SELLER-10'), false);
  assert.equal(doneHasEntry(done, 'T-SEL'), false);
  assert.equal(doneHasEntry(done, 'T-B'), false);
});
