// 觀戰狀態過濾（伺服器權威）：觀戰者只能看場面與公開資訊。
// 輸入是 Game.getState(某位玩家) 的快照，輸出把雙方手牌都遮成 null
// （只留張數），並移除其他會洩漏隱藏資訊的欄位：
//   - pendingEffectChoice 的 candidates（可能含手牌/牌庫卡）→ 只留 waiting 形狀
//   - pendingBurstHint 的 uids（爆發卡身分線索）→ 只留 ownerIdx + 張數
//   - recentLog 的 set-burst cardId（覆蓋設置的爆發卡是隱藏資訊）→ 移除 cardId/uid
//   - recentLog 的 effect target（可能是手牌/牌庫目標）→ 移除 target
// 場上卡、棄牌區、魂狀態、幻影、生命/核心/牌庫張數都是公開資訊，保留。
// 純函式、不修改輸入，方便 Node 測試（test-improvements7-b.mjs）。

export const MAX_SPECTATORS_PER_ROOM = 50;

function maskLogEntry(entry) {
  if (!entry || typeof entry !== 'object') return entry;
  if (entry.type === 'set-burst') {
    const { cardId, uid, ...rest } = entry;
    return rest;
  }
  if (entry.type === 'effect' && 'target' in entry) {
    const { target, ...rest } = entry;
    return rest;
  }
  return { ...entry };
}

// 批次94：房主可開「觀戰可看手牌」（參考站標籤）；seeHands 時保留
// 雙方手牌卡面（輸入須為 getState(null) 雙手牌快照），爆發埋伏/
// 效果候選/log 隱藏資訊仍遮蔽不洩漏。
export function maskStateForSpectator(state, { seeHands = false } = {}) {
  if (!state || !Array.isArray(state.players)) return state;
  return {
    ...state,
    spectating: true,
    players: state.players.map((p) => ({
      ...p,
      hand: seeHands ? [...(p.hand || [])] : (p.hand || []).map(() => null),
      handCount: p.handCount ?? (p.hand || []).length,
      burstZoneCards: [], // 批次89：爆發埋伏卡面觀戰保密，只留張數
    })),
    pendingEffectChoice: state.pendingEffectChoice
      ? {
          // kind/phase/destination 是公開資訊（效果文本可見），候選卡面移除。
          kind: state.pendingEffectChoice.kind || 'target',
          phase: state.pendingEffectChoice.phase || 'pick',
          destination: state.pendingEffectChoice.destination ?? null,
          playerIdx: state.pendingEffectChoice.playerIdx,
          sourcePlayerIdx: state.pendingEffectChoice.sourcePlayerIdx
            ?? state.pendingEffectChoice.playerIdx,
          sourceCardId: state.pendingEffectChoice.sourceCardId,
          actionType: state.pendingEffectChoice.actionType,
          waiting: true,
        }
      : null,
    pendingBurstHint: state.pendingBurstHint
      ? {
          ownerIdx: state.pendingBurstHint.ownerIdx,
          count: state.pendingBurstHint.uids?.length ?? state.pendingBurstHint.count ?? 0,
        }
      : null,
    recentLog: (state.recentLog || []).map(maskLogEntry),
    // 批次50：logWindow 同 recentLog 遮罩（爆發卡/效果目標不洩漏）。
    logWindow: (state.logWindow || state.recentLog || []).map(maskLogEntry),
  };
}
