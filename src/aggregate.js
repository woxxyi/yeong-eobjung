export function tally(votes) {
  const counts = {};
  for (const v of votes) {
    if (v.attending === 1 && v.restaurant_id != null) {
      counts[v.restaurant_id] = (counts[v.restaurant_id] || 0) + 1;
    }
  }
  return counts;
}

export function computeWinner(votes) {
  const counts = tally(votes);
  let winner = null;
  let best = -1;
  for (const idStr of Object.keys(counts)) {
    const id = Number(idStr);
    const c = counts[idStr];
    if (c > best || (c === best && (winner === null || id < winner))) {
      best = c;
      winner = id;
    }
  }
  return winner;
}

export function attendance(members, votes) {
  const attendingSet = new Set();
  const votedSet = new Set();
  for (const v of votes) {
    votedSet.add(v.member_id);
    if (v.attending === 1) attendingSet.add(v.member_id);
  }
  const attending = [];
  const absent = [];
  const notVoted = [];
  for (const m of members) {
    if (attendingSet.has(m.id)) attending.push(m.id);
    else if (votedSet.has(m.id)) absent.push(m.id);
    else notVoted.push(m.id);
  }
  return { attending, absent, notVoted };
}
