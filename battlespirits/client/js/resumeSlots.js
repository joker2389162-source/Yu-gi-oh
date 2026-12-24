// 批次43：續局多槽——每模式一槽（故事/每日/限時活動/一般對電腦），
// 打故事打到一半去打每日，不再互相覆蓋。舊單槽 bs_local_resume_v1
// 讀取時自動遷移進對應模式槽。
export const RESUME_SLOTS_KEY = 'bs_local_resume_slots_v1';
export const LEGACY_RESUME_KEY = 'bs_local_resume_v1';
export const RESUME_SLOT_LABELS = {
  story: '故事', daily: '每日挑戰', weekly: '限時活動', pve: '對電腦',
};
export function resumeSlotOf(snap) {
  if (!snap) return 'pve';
  if (snap.story) return 'story';
  if (snap.daily) return 'daily';
  if (snap.weekly) return 'weekly';
  return 'pve';
}
function validSnap(v) { return !!(v && v.game && v.deckAId && v.deckBId); }
export function parseResumeSlots(raw, legacyRaw = null) {
  const slots = {};
  try {
    const v = JSON.parse(raw || 'null');
    if (v && typeof v === 'object') {
      for (const k of Object.keys(RESUME_SLOT_LABELS)) {
        if (validSnap(v[k])) slots[k] = v[k];
      }
    }
  } catch { /* 損壞視同空 */ }
  if (legacyRaw) {
    try {
      const legacy = JSON.parse(legacyRaw);
      if (validSnap(legacy)) {
        const slot = resumeSlotOf(legacy);
        if (!slots[slot]) slots[slot] = legacy;
      }
    } catch { /* 忽略 */ }
  }
  return slots;
}
export function upsertResumeSlot(slots, snap) {
  const next = { ...(slots || {}) };
  if (validSnap(snap)) next[resumeSlotOf(snap)] = snap;
  return next;
}
export function removeResumeSlot(slots, slot) {
  const next = { ...(slots || {}) };
  delete next[slot];
  return next;
}
export function listResumeSlots(slots) {
  return Object.keys(RESUME_SLOT_LABELS)
    .filter((k) => validSnap(slots?.[k]))
    .map((k) => ({ slot: k, label: RESUME_SLOT_LABELS[k], snap: slots[k] }))
    .sort((a, b) => (b.snap.savedAt || 0) - (a.snap.savedAt || 0));
}
function storage() { try { return localStorage; } catch { return null; } }
export function loadResumeSlots() {
  const st = storage(); if (!st) return {};
  try { return parseResumeSlots(st.getItem(RESUME_SLOTS_KEY), st.getItem(LEGACY_RESUME_KEY)); }
  catch { return {}; }
}
export function saveResumeSlots(slots) {
  const st = storage(); if (!st) return;
  try {
    st.setItem(RESUME_SLOTS_KEY, JSON.stringify(slots || {}));
    st.removeItem(LEGACY_RESUME_KEY);
  } catch { /* 容量不足忽略 */ }
}
export function saveResumeSlot(snap) { saveResumeSlots(upsertResumeSlot(loadResumeSlots(), snap)); }
export function clearResumeSlot(slot) { saveResumeSlots(removeResumeSlot(loadResumeSlots(), slot)); }
