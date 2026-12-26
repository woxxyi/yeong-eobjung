import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tally, computeWinner, attendance } from '../src/aggregate.js';

test('tally counts only attending votes with a restaurant', () => {
  const votes = [
    { member_id: 1, restaurant_id: 10, attending: 1 },
    { member_id: 1, restaurant_id: 11, attending: 1 },
    { member_id: 2, restaurant_id: 10, attending: 1 },
    { member_id: 3, restaurant_id: null, attending: 0 },
  ];
  assert.deepEqual(tally(votes), { 10: 2, 11: 1 });
});

test('computeWinner picks max, tie-break lowest id', () => {
  const votes = [
    { member_id: 1, restaurant_id: 11, attending: 1 },
    { member_id: 2, restaurant_id: 10, attending: 1 },
  ];
  assert.equal(computeWinner(votes), 10); // tie 1-1 → lowest id
});

test('computeWinner returns null when no attending votes', () => {
  assert.equal(computeWinner([{ member_id: 1, restaurant_id: null, attending: 0 }]), null);
});

test('attendance classifies members', () => {
  const members = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }];
  const votes = [
    { member_id: 1, restaurant_id: 10, attending: 1 },
    { member_id: 2, restaurant_id: null, attending: 0 },
  ];
  const a = attendance(members, votes);
  assert.deepEqual(a.attending, [1]);
  assert.deepEqual(a.absent, [2]);
  assert.deepEqual(a.notVoted, [3, 4]);
});
