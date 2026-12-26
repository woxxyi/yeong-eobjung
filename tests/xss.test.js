import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// app.js를 가짜 DOM에서 실행해 투표 화면 HTML을 검사한다
test('vote screen escapes user input and drops non-http map links', async () => {
  const vote = { innerHTML: '', querySelectorAll: () => [] };
  const stub = {};
  const ctx = vm.createContext({
    document: { querySelector: (s) => (s === '#vote' ? vote : stub), querySelectorAll: () => [] },
    localStorage: { getItem: () => null, removeItem() {} },
    fetch: () => new Promise(() => {}), // init()은 여기서 멈춘다
  });
  vm.runInContext(readFileSync(new URL('../public/app.js', import.meta.url), 'utf8'), ctx);
  const evil = '<img src=x onerror=alert(1)>';
  for (const map_url of ['javascript:alert(1)', '"><img src=x>']) {
    for (const status of ['open', 'closed']) {
      await vm.runInContext('renderVote', ctx)({
        round: { id: 1, status }, tally: {}, winner: 1,
        attendance: { attendingCount: 0, notVotedCount: 0, absent: [1] },
        restaurants: [{ id: 1, name: evil, category: evil, map_url }],
      });
      assert.ok(!vote.innerHTML.includes('<img'), vote.innerHTML);
      assert.ok(!vote.innerHTML.includes('javascript:'), vote.innerHTML);
    }
  }
  vm.runInContext(`nameById = { 1: ${JSON.stringify(evil)} }`, ctx);
  await vm.runInContext('renderVote', ctx)({
    round: { id: 1, status: 'open' }, tally: {}, winner: null,
    attendance: { attendingCount: 0, notVotedCount: 0, absent: [1] }, restaurants: [],
  });
  assert.ok(!vote.innerHTML.includes('<img'), vote.innerHTML);
});
