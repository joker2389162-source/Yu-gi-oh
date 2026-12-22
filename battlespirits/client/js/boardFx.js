// 盤面差異計算（純函式）：給音效補觸發與 CSS 動畫用。
// playUI 每次 render 前把「上一份 state」與「新 state」丟進來，
// 得到這次新上場/離場的卡、生命變化、手牌增加、攻擊/攔截宣告等，
// 再決定要播什麼音、給哪些元素加動畫 class。
// prev 為 null（開局/重連後第一份 state）→ baseline=true，全部不觸發，
// 避免開局或斷線重連時把既有盤面當成新事件重播。

export function diffBoardStates(prev, next, prevViewer = null, nextViewer = null) {
  const empty = {
    baseline: true,
    newFieldUids: [],
    goneFieldUids: [],
    lifeDelta: [0, 0], // 負數 = 生命減少
    handGrewBy: 0, // 觀看者手牌淨增加張數（抽牌滑入動畫）
    attackerUid: null, // 本次新宣告的攻擊者
    blockerUid: null, // 本次新宣告的攔截者
    winnerChanged: false,
  };
  if (!prev || !next || !Array.isArray(prev.players) || !Array.isArray(next.players)) {
    return empty;
  }

  const fieldUids = (state) => {
    const set = new Set();
    for (const p of state.players) for (const c of p.field || []) set.add(c.uid);
    return set;
  };
  const prevUids = fieldUids(prev);
  const nextUids = fieldUids(next);

  const lifeDelta = [0, 1].map((i) =>
    (next.players[i]?.life ?? 0) - (prev.players[i]?.life ?? 0));

  // 本機雙人換邊時觀看者手牌整副不同，不能當成抽牌
  let handGrewBy = 0;
  if (nextViewer !== null && nextViewer !== undefined && prevViewer === nextViewer) {
    const prevHand = prev.players[nextViewer]?.hand?.length ?? 0;
    const nextHand = next.players[nextViewer]?.hand?.length ?? 0;
    handGrewBy = Math.max(0, nextHand - prevHand);
  }

  const prevAtk = prev.pendingAttack || null;
  const nextAtk = next.pendingAttack || null;
  const attackerUid = nextAtk && (!prevAtk || prevAtk.attackerUid !== nextAtk.attackerUid)
    ? nextAtk.attackerUid
    : null;
  const blockerUid = nextAtk?.blockerUid && prevAtk?.blockerUid !== nextAtk.blockerUid
    ? nextAtk.blockerUid
    : null;

  return {
    baseline: false,
    newFieldUids: [...nextUids].filter((uid) => !prevUids.has(uid)),
    goneFieldUids: [...prevUids].filter((uid) => !nextUids.has(uid)),
    lifeDelta,
    handGrewBy,
    attackerUid,
    blockerUid,
    winnerChanged: prev.winner === null && next.winner !== null,
  };
}

// 依盤面差異補音效：線上 recentLog 視窗（10 筆）被大量事件擠爆時，
// log 差異可能漏掉關鍵事件，用 state 差異補上（已有同類音效就不重複）。
// 回傳要附加的音效名稱陣列。
export function fallbackSoundsFromDiff(diff, next, viewerIndex, soundsAlready) {
  if (!diff || diff.baseline || !next) return [];
  const have = new Set(soundsAlready || []);
  const out = [];
  if ((diff.lifeDelta[0] < 0 || diff.lifeDelta[1] < 0) && !have.has('life')) {
    out.push('life');
  }
  if (diff.winnerChanged && !have.has('win') && !have.has('lose')) {
    out.push(viewerIndex === null || viewerIndex === undefined || next.winner === viewerIndex
      ? 'win'
      : 'lose');
  }
  if (diff.newFieldUids.length && !have.has('summon') && !have.has('burst')) {
    out.push('summon');
  }
  if (diff.goneFieldUids.length && !have.has('destroy') && !have.has('summon')
    && diff.lifeDelta[0] >= 0 && diff.lifeDelta[1] >= 0) {
    // 離場但 log 沒抓到破壞、且不是生命傷害結算 → 補一聲破壞
    // （回手也會走到這裡，聲音語意上同屬離場，可接受。
    //   有 summon 音時不補：Brave 合體會讓 Brave 離開場面，那不是破壞）
    out.push('destroy');
  }
  return out;
}
