// 批次39：效果優先順位建模（綜合規則9-1-2-2）
// できない（禁止）＞ しなければならない（義務）＞ する＝できる（通常/任意）
export const PRIORITY = { NORMAL: 0, MUST: 1, CANNOT: 2 };
const LOCK_TYPES = new Set(['combatRestriction','combatLock','attackStepLock','drawLock','coreMoveLock','corePlaceLock','kourinLock','burstLock','burstSetLock','flashLock','mainStepLock','handGainLock','handReturnLock','lifeChangeLock','surviveLock','sealLock','braveReleaseLock','alleviationLock','summonPayLock','reservePayLock','refreshRestriction','useRestriction']);
const MUST_TYPES = new Set(['forcedAttack','mustAttack','designatedAttack']);
export function classifyPriority(clause) {
  const body = clause?.body || '';
  const types = (clause?.actions || []).map(a => a.type);
  if (types.some(t => LOCK_TYPES.has(t)) || /できない|してはならない|発揮できない/.test(body)) return PRIORITY.CANNOT;
  if (types.some(t => MUST_TYPES.has(t)) || /しなければならない|必ず/.test(body)) return PRIORITY.MUST;
  return PRIORITY.NORMAL;
}
export function resolvePriority(levels) {
  const cannot = levels.includes(PRIORITY.CANNOT);
  const must = levels.includes(PRIORITY.MUST);
  return { cannot, must, allowed: !cannot, compelled: must && !cannot,
    level: cannot ? PRIORITY.CANNOT : must ? PRIORITY.MUST : PRIORITY.NORMAL };
}
