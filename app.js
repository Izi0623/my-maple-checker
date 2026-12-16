import { bosses, createProfile, weekKey, weekLabel, bossSetting, income, totals, MAX_WEEKLY_BOSSES, canClearBoss, bossCycle, monthKey, monthlyProjection, cashValue, setRoutineClears, parsePower, mergeFetchedCharacter, applyManualCharacter } from './model.js?v=20261118-8';
import { createReminders } from './reminders.js?v=20261014-1';
import { createCalendar } from './calendar.js?v=20261118-1';
import { sanitizeEvents, saveEvent } from './calendar-model.js?v=20261118-1';
import { parseCalendarLink, hasCalendarLinkTrigger } from './calendar-link.js?v=20261118-1';
import { fetchCharacter } from './character-api.js?v=20261118-8';
import { readStoredApiKey, saveApiKey, clearApiKey } from './api-key-store.js?v=20261118-9';
import { exportState } from './export-data.js?v=20261118-9';
const $ = selector => document.querySelector(selector);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => Math.floor(n).toLocaleString('ko-KR');
const compact = n => n >= 100000000 ? `${(n / 100000000).toFixed(2)}억` : `${money(Math.floor(n / 10000))}만`;
const powerLabel = n => n >= 100000000 ? `${(n / 100000000).toFixed(2).replace(/\.?0+$/, '')}억` : n >= 10000 ? `${money(Math.floor(n / 10000))}만` : money(n);
// 수정 창에는 저장된 값을 그대로 되돌려 넣는다. 억·만 표기로 정확히 표현되지 않는 값은 숫자로 보여 준다.
const powerInput = n => {
  const eok = Math.floor(n / 100000000), man = Math.floor((n % 100000000) / 10000), rest = n % 10000;
  const text = [eok && `${eok}억`, man && `${man}만`, rest && String(rest)].filter(Boolean).join(' ');
  return text && parsePower(text) === n ? text : money(n);
};
// 화면 곳곳에 쓰는 컬러 아이콘. 모두 테마 색(currentColor)을 따라간다.
const ICON_POWER = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M13.4 2.8 5.6 13.7h5.2l-.9 7.5 7.9-11.2h-5.2l.8-7.2Z" fill="currentColor"/></svg>';
const ICON_KEY = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="8.7" cy="8.7" r="4.6" stroke="currentColor" stroke-width="1.9"/><path d="m12 12 7.5 7.5M16.3 16.3l2-2M18.7 18.7l2-2" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>';
const ICON_CHECK_CIRCLE = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.9"/><path d="m8.2 12.2 2.7 2.7 5.2-5.5" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const STORAGE = 'maple-weekly-v1';
const demo = { id: 'demo', name: '메이플 모험가', className: '히어로', world: '스카니아', level: 260, source: 'demo' };
let state = { calendarEvents: [], characterOrder: [], mesoRate: 1500, monthlyWeeks: 4, active: 'demo', profiles: { demo: createProfile(demo) } };
// 새로고침·재방문에도 연결이 유지되도록 이 브라우저에 저장해 둔 키로 시작한다.
let nexonApiKey = readStoredApiKey();
let lookupController;
let storageError = false;
try {
  const saved = JSON.parse(localStorage.getItem(STORAGE) || 'null');
  if (saved && typeof saved.profiles === 'object' && saved.profiles && saved.profiles[saved.active]) {
    const profiles = {};
    for (const [id, p] of Object.entries(saved.profiles)) {
      if (!p?.character?.name || !Array.isArray(p.routine) || !p.weeks || !p.settings) throw new Error('Invalid data');
      const safe = createProfile(p.character);
      safe.settings = {};
      safe.routine = [...new Set(p.routine)].filter(id => bosses.some(b => b.id === id));
      for (const boss of bosses) {
        const s = p.settings[boss.id];
        if (!s) continue;
        const prices = {};
        for (const [tier] of boss.tiers) {
          const n = s.prices?.[tier];
          if (Number.isSafeInteger(n) && n >= 0 && n <= 1e12) prices[tier] = n;
        }
        safe.settings[boss.id] = { tier: s.tier, party: Number.isInteger(s.party) && s.party >= 1 && s.party <= 6 ? s.party : 1, prices, note: typeof s.note === 'string' ? s.note.slice(0, 500) : '' };
      }
      for (const [key, clears] of Object.entries(p.weeks)) {
        if (/^\d{4}-\d{2}-\d{2}$/.test(key) && Array.isArray(clears)) safe.weeks[key] = [...new Set(clears)].filter(id => bosses.some(b => b.id === id));
      }
      for (const [month, entries] of Object.entries(p.months || {})) {
        if (/^\d{4}-\d{2}$/.test(month) && Array.isArray(entries)) safe.months[month] = [...new Set(entries)].filter(id => bosses.some(b => b.id === id && bossCycle(b) === 'monthly'));
      }
      profiles[id] = safe;
    }
    state = { calendarEvents: sanitizeEvents(saved.calendarEvents), active: saved.active, profiles, characterOrder: Array.isArray(saved.characterOrder) ? saved.characterOrder : Object.keys(profiles), mesoRate: Number.isSafeInteger(saved.mesoRate) && saved.mesoRate >= 0 && saved.mesoRate <= 1e8 ? saved.mesoRate : 1500, monthlyWeeks: saved.monthlyWeeks === 5 ? 5 : 4 };
  }
} catch { storageError = true; }
let key = weekKey();
let month = monthKey();
let cycle = 'weekly';
let filter = 'all';
let search = '';
let editingPrice;
let editingNote;
let routineDraft = [];
let recommendedSettings;
let toastTimer;
const profile = () => state.profiles[state.active];
const periodKey = () => cycle === 'monthly' ? month : key;
const records = () => cycle === 'monthly' ? profile().months : profile().weeks;
const clears = () => (records()[periodKey()] || []).filter(id => bosses.some(b => b.id === id && bossCycle(b) === cycle));
const routine = () => profile().routine.filter(id => bosses.some(b => b.id === id && bossCycle(b) === cycle));
function toast(message) {
  $('#toast').textContent = message;
  $('#toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('#toast').classList.remove('show'), 3500);
}
function save() {
  try { localStorage.setItem(STORAGE, JSON.stringify(state)); }
  catch { toast('자동 저장할 수 없어요. 기록 내보내기로 데이터를 보관해 주세요.'); }
}
function removeDemoProfiles() {
  const characters = Object.entries(state.profiles).filter(([, p]) => p.character.source !== 'demo');
  if (!characters.length) return false;
  let removed = false;
  for (const [id, p] of Object.entries(state.profiles)) {
    if (p.character.source === 'demo') { delete state.profiles[id]; removed = true; }
  }
  if (!state.profiles[state.active]) state.active = characters[0][0];
  return removed;
}
function portrait(character, large = false) {
  const safeImage = typeof character.image === 'string' && /^https:\/\//.test(character.image);
  return `<div class="portrait ${large ? 'large' : ''} ${safeImage ? 'has-image' : ''}">${safeImage ? `<img src="${esc(character.image)}" alt="${esc(character.name)} 캐릭터" referrerpolicy="no-referrer">` : ''}<span class="avatar-hair"></span><span class="avatar-face"><i></i><i></i></span><span class="avatar-body"></span><span class="avatar-sword"></span></div>`;
}
function bossPortrait(boss, small = false) {
  return `<span class="boss-avatar ${small ? 'small-avatar' : ''}" style="--boss-color:${boss.color}"><img src="${boss.image}" alt="${boss.name}" loading="lazy"><span class="boss-image-fallback" aria-hidden="true">${boss.mark}</span></span>`;
}
// 사진 서버나 파일 로딩에 실패해도 목록과 조작은 사용할 수 있다.
document.addEventListener('error', e => {
  if (e.target instanceof HTMLImageElement) e.target.parentElement.classList.add('image-failed');
}, true);
function characterOrder() {
  state.characterOrder = [...new Set([...state.characterOrder, ...Object.keys(state.profiles)])].filter(id => state.profiles[id]);
  return state.characterOrder;
}
function updateCharacterNavigation() {
  const tabs = $('#character-tabs');
  $('#previous-characters').disabled = tabs.scrollLeft <= 1;
  $('#next-characters').disabled = tabs.scrollLeft + tabs.clientWidth >= tabs.scrollWidth - 1;
}
function renderCharacter() {
  const tabs = $('#character-tabs');
  const scrollLeft = tabs.scrollLeft;
  const c = profile().character;
  $('#character-tabs').innerHTML = characterOrder().map(id => { const p = state.profiles[id]; return `<button class="character-tab ${id === state.active ? 'selected' : ''}" data-character="${esc(id)}" title="${esc(p.character.name)}">${esc(p.character.name)}</button>`; }).join('');
  tabs.scrollLeft = scrollLeft;
  const selected = tabs.querySelector('.selected');
  const viewport = tabs.getBoundingClientRect();
  const bounds = selected.getBoundingClientRect();
  if (bounds.left < viewport.left) tabs.scrollLeft -= viewport.left - bounds.left;
  if (bounds.right > viewport.right) tabs.scrollLeft += bounds.right - viewport.right;
  updateCharacterNavigation();
  const source = c.source === 'nexon' ? 'Nexon 조회' : c.source === 'demo' ? '데모 캐릭터' : '직접 등록';
  $('#character-card').innerHTML = `<div class="character-visual"><span class="character-source">${source}</span><div class="orbit orbit-one"></div><div class="orbit orbit-two"></div><span class="sparkle s-one">✦</span><span class="sparkle s-two">✧</span>${portrait(c, true)}</div><div class="character-info"><h3>${esc(c.name)}</h3><p>${c.level ? `Lv. ${esc(c.level)} <span>·</span> ` : ''}${esc(c.className || '나의 모험가')}</p><span class="world-badge"><span class="live-dot"></span>${esc(c.world || '직접 등록 캐릭터')}</span>${c.combatPower ? `<span class="power-badge">${ICON_POWER}전투력 ${powerLabel(c.combatPower)}</span><span class="power-hint">${c.combatPowerDate ? `Nexon 최근 7일 최고 · ${esc(c.combatPowerDate.slice(5).replace('-', '.'))} 기준` : '직접 입력한 전투력'}</span>` : ''}${c.source === 'demo' ? '<p class="demo-notice">체험용 캐릭터예요. ＋ 버튼으로<br>내 캐릭터를 등록해 보세요.</p>' : ''}<button class="text-button refresh-photo" data-refresh-character>사진·정보 새로 불러오기</button>${c.source !== 'demo' ? `<button class="text-button power-edit" data-edit-power>${c.combatPower ? '전투력 수정' : '전투력 입력'}</button><button class="text-button delete-character" data-delete-character>캐릭터 삭제</button>` : ''}</div>`;
  $('#routine-summary').innerHTML = `<span>저장된 기본 보스</span><strong>${profile().routine.filter(id => bosses.some(b => b.id === id && bossCycle(b) !== 'legacy')).length} 마리</strong>`;
}
function renderTotals() {
  const total = totals(profile(), periodKey(), cycle);
  $('#earned-cash').textContent = state.mesoRate === null ? '메소 시세를 입력하면 현금 가치가 표시돼요.' : `현금 환산 약 ${money(cashValue(total.earned, state.mesoRate))}원`;
  const projection = monthlyProjection(state.profiles, state.monthlyWeeks);
  const monthly = cycle === 'monthly';
  const amountKey = monthly ? 'monthly' : 'weekly';
  const expectedIncome = projection[amountKey];
  $('#expected-income-label').textContent = monthly ? '이번 달 예상 수익' : '이번 주 예상 수익';
  $('#monthly-earned').textContent = money(expectedIncome);
  $('#monthly-cash').textContent = state.mesoRate === null ? '메소 시세를 입력하면 현금 가치가 표시돼요.' : `현금 환산 약 ${money(cashValue(expectedIncome, state.mesoRate))}원`;
  $('#monthly-scope').textContent = `전체 ${projection.characters.length}캐릭터 · ${monthly ? state.monthlyWeeks + '주' : '1주'}`;
  $('#monthly-formula').textContent = monthly
    ? `선택한 주간 보스를 매주 모두 완료할 때: 전체 주간 ${money(projection.weekly)} 메소 × ${state.monthlyWeeks}주 + 월간 보스 ${money(projection.monthlyBosses)} 메소 (1회).`
    : '선택한 주간 보스를 이번 주에 모두 완료할 때의 전체 캐릭터 예상 수익이에요.';
  $('#monthly-breakdown').innerHTML = [...projection.characters].sort((a, b) => a[amountKey] - b[amountKey]).map(c => `<div class="monthly-character"><span>${esc(c.name)}</span><strong>${money(c[amountKey])} 메소</strong></div>`).join('');
  const count = routine().length;
  const percent = total.expected ? Math.round(total.earned / total.expected * 100) : 0;
  $('#earned').textContent = money(total.earned);
  $('#expected').textContent = money(total.expected);
  $('#earnings-percent').textContent = `${percent}% 달성`;
  $('#progress-fill').style.width = `${percent}%`;
  $('#clear-count').textContent = clears().length;
  // 월간 기록은 주간 12개 상한이 없으므로 선택한 월간 보스 수를 그대로 분모로 쓴다.
  $('#total-count').textContent = cycle === 'monthly' ? (count ? ` / ${count}` : '') : ` / ${MAX_WEEKLY_BOSSES}`;
  $('#remaining').textContent = count - total.count;
  $('#remaining-income').innerHTML = `${compact(total.expected - total.earned)} <small>메소</small>`;
  $('#boss-count').textContent = count;
  $('#filter-all-count').textContent = count;
  $('#filter-pending-count').textContent = count - total.count;
  $('#filter-done-count').textContent = total.count;
  const unknown = bosses.filter(b => routine().includes(b.id) && bossSetting(profile(), b).price === null).length;
  $('#bulk-check-label').hidden = cycle !== 'weekly';
  const checkedCount = routine().filter(id => clears().includes(id)).length;
  $('#check-all-bosses').checked = count > 0 && checkedCount === count;
  $('#check-all-bosses').indeterminate = checkedCount > 0 && checkedCount < count;
  $('#check-all-bosses').disabled = count === 0;
  $('#price-status').textContent = unknown ? `가격 확인이 필요한 보스 ${unknown}개는 수익 합산에서 제외됩니다.` : '기본 가격은 제공하신 엑셀의 변경 가격을 적용했어요. 엑셀에 없는 난이도는 공개 참고값으로 구분합니다.';
}
const bossIncome = b => { const s = bossSetting(profile(), b); return income(s.price, s.party) ?? Infinity; };
function renderBosses() {
  const p = profile();
  const visible = bosses.filter(b => p.routine.includes(b.id) && bossCycle(b) === cycle && b.name.includes(search) && (filter === 'all' || (filter === 'done' ? clears().includes(b.id) : !clears().includes(b.id)))).sort((a, b) => bossIncome(a) - bossIncome(b));
  $('#boss-list').innerHTML = visible.length ? visible.map(b => {
    const s = bossSetting(p, b);
    const done = clears().includes(b.id);
    const note = p.settings[b.id]?.note || '';
    return `<div class="boss-row ${done ? 'done' : ''}" data-boss="${b.id}" data-difficulty="${esc(s.tier)}" data-party-size="${s.party}"><div class="boss-identity"><label class="clear-checkbox"><input type="checkbox" data-clear="${b.id}" ${done ? 'checked' : ''} aria-label="${b.name} 처치 완료"><span>✓</span></label>${bossPortrait(b)}<div class="boss-name"><strong>${b.name}</strong><select data-tier="${b.id}" aria-label="${b.name} 난이도">${b.tiers.map(([tier]) => `<option ${tier === s.tier ? 'selected' : ''}>${tier}</option>`).join('')}</select></div></div><label class="party-select ${s.party > 1 ? 'is-party' : ''}"><select data-party="${b.id}" aria-label="${b.name} 파티 인원">${Array.from({ length: s.maxParty }, (_, i) => i + 1).map(n => `<option value="${n}" ${s.party === n ? 'selected' : ''}>${n === 1 ? '솔로' : `${n}인`}</option>`).join('')}</select></label><button class="boss-income" data-price="${b.id}" aria-label="${b.name} 결정석 가격 수정"><strong>${s.price === null ? '가격 확인 필요' : money(income(s.price, s.party))}</strong><span>${s.custom ? '수정한 가격' : s.price === null ? '판매가 입력' : s.priceSource === 'excel' ? '엑셀 변경 가격' : '공개 참고값'} <span class="edit-pencil">✎</span></span></button><button class="boss-memo ${note ? 'has-note' : ''}" data-note="${b.id}" aria-label="${b.name} 동행 메모 ${note ? '수정' : '추가'}"><span class="memo-icon" aria-hidden="true">✎</span><span class="memo-preview">${note ? esc(note) : '동행 메모 추가'}</span>${note ? '<span class="memo-edit-label">수정</span>' : ''}</button></div>`;
  }).join('') : `<div class="empty-state"><span>✧</span><h3>${routine().length === 0 ? (cycle === 'monthly' ? '월간 보스 루틴을 만들어 보세요' : '나만의 보스 루틴을 만들어 보세요') : filter === 'done' ? '아직 클리어한 보스가 없어요' : '표시할 보스가 없어요'}</h3><p>${routine().length === 0 ? (cycle === 'monthly' ? '기본 보스 설정에서 이번 달에 잡을 월간 보스를 선택해 주세요.' : '기본 보스 설정에서 매주 잡는 보스를 선택해 주세요.') : '필터나 검색어를 바꾸어 보세요.'}</p></div>`;
}
function render() {
  $('.week-chip').hidden = cycle === 'calendar';
  $('#boss-view').hidden = cycle === 'calendar';
  $('#calendar-panel').hidden = cycle !== 'calendar';
  renderCharacter();
  if (cycle === 'calendar') { calendar.render(); return; }
  const monthly = cycle === 'monthly';
  $('#week-label').textContent = monthly ? `${month.slice(0, 4)}년 ${Number(month.slice(5))}월` : weekLabel(key);
  $('#period-range-label').textContent = monthly ? '이번 달 보스 기록' : '이번 주 보스 기록';
  $('.reset-label').textContent = monthly ? '매월 1일 00:00 초기화 · 한국 시간' : '매주 목요일 00:00 초기화 · 한국 시간';
  $('#period-earning-label').textContent = monthly ? '월간 보스 획득 수익' : '이번 주 획득 수익';
  $('#period-title').textContent = monthly ? '월간 보스 체크리스트' : '주간 보스 체크리스트';
  $('#period-help').textContent = monthly ? '검은 마법사는 월간 기록이며 주간 12개 제한에 포함되지 않아요.' : '캐릭터당 주간 최대 12개 · 내 수익이 낮은 순서로 표시돼요.';
  renderTotals(); renderBosses();
}
// 탭과 링크 이동이 같은 방식으로 화면을 바꾸도록 한 곳에 모은다.
function selectCycle(next) {
  cycle = next;
  document.querySelectorAll('[data-cycle]').forEach(b => { const on = b.dataset.cycle === next; b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on)); });
  filter = 'all'; search = ''; $('#boss-search').value = '';
  document.querySelectorAll('[data-filter]').forEach(b => b.classList.toggle('active', b.dataset.filter === 'all'));
  render();
}
$('#period-tabs').addEventListener('click', e => {
  const button = e.target.closest('[data-cycle]'); if (!button) return;
  selectCycle(button.dataset.cycle);
});
function updateSetting(id, values) {
  const p = profile();
  p.settings[id] = { ...p.settings[id], ...values };
  save(); renderTotals(); renderBosses();
}
$('#check-all-bosses').addEventListener('change', e => {
  if (!setRoutineClears(profile(), periodKey(), e.target.checked, cycle)) toast('기존 처치 기록을 포함해 한 주 최대 12개까지만 체크할 수 있어요.');
  else save();
  renderTotals(); renderBosses();
});
$('#boss-list').addEventListener('change', e => {
  const el = e.target;
  if (el.dataset.clear) {
    if (cycle === 'weekly' && el.checked && !canClearBoss(clears(), el.dataset.clear)) {
      el.checked = false; toast('캐릭터당 한 주에 최대 12개까지만 처치 체크할 수 있어요.'); return;
    }
    const next = new Set(records()[periodKey()] || []);
    el.checked ? next.add(el.dataset.clear) : next.delete(el.dataset.clear);
    records()[periodKey()] = [...next]; save(); renderTotals(); renderBosses();
  }
  if (el.dataset.tier) updateSetting(el.dataset.tier, { tier: el.value });
  if (el.dataset.party) updateSetting(el.dataset.party, { party: Number(el.value) });
});
$('#boss-list').addEventListener('click', e => {
  const noteButton = e.target.closest('[data-note]');
  if (noteButton) {
    editingNote = noteButton.dataset.note;
    const boss = bosses.find(b => b.id === editingNote);
    $('#note-title').textContent = `${boss.name} 동행 메모`;
    $('#note-input').value = profile().settings[boss.id]?.note || '';
    renderNoteCount();
    $('#note-dialog').showModal();
    return;
  }
  const button = e.target.closest('[data-price]');
  if (!button) return;
  editingPrice = button.dataset.price;
  const boss = bosses.find(b => b.id === editingPrice);
  const s = bossSetting(profile(), boss);
  $('#price-title').textContent = `${boss.name} · ${s.tier}`;
  $('#price-input').value = s.price ?? '';
  $('#price-source-info').textContent = `${boss.priceSources?.[s.tier] === 'excel' ? '기본값: 보스 결정석 가격.xlsx의 변경 가격' : '기본값: 공개 참고표 (엑셀에 없는 난이도)'}${s.custom ? ' · 현재 직접 수정한 가격이 적용되어 있어요.' : ''}`;
  $('#price-dialog').showModal();
});
function renderNoteCount() {
  $('#note-count').textContent = `${$('#note-input').value.length} / 500`;
}
$('#note-input').addEventListener('input', renderNoteCount);
$('#note-form').addEventListener('submit', e => {
  e.preventDefault();
  updateSetting(editingNote, { note: $('#note-input').value.trim().slice(0, 500) });
  $('#note-dialog').close(); toast('동행 메모를 저장했어요.');
});
$('#delete-note').addEventListener('click', () => {
  updateSetting(editingNote, { note: '' });
  $('#note-dialog').close(); toast('동행 메모를 삭제했어요.');
});
$('#price-form').addEventListener('submit', e => {
  e.preventDefault();
  const value = Number($('#price-input').value);
  if (!Number.isSafeInteger(value) || value < 0 || value > 1e12) return;
  const boss = bosses.find(b => b.id === editingPrice);
  const s = bossSetting(profile(), boss);
  updateSetting(boss.id, { prices: { ...profile().settings[boss.id]?.prices, [s.tier]: value } });
  $('#price-dialog').close(); toast('결정석 가격을 저장했어요.');
});
$('#price-default').addEventListener('click', () => {
  const boss = bosses.find(b => b.id === editingPrice);
  const s = bossSetting(profile(), boss);
  const prices = { ...profile().settings[boss.id]?.prices }; delete prices[s.tier];
  updateSetting(boss.id, { prices }); $('#price-dialog').close(); toast('표의 기본 가격으로 복원했어요.');
});
$('#boss-filters').addEventListener('click', e => {
  const button = e.target.closest('[data-filter]');
  if (!button) return;
  filter = button.dataset.filter;
  document.querySelectorAll('[data-filter]').forEach(b => b.classList.toggle('active', b === button)); renderBosses();
});
$('#boss-search').addEventListener('input', e => { search = e.target.value.trim(); renderBosses(); });
$('#reset-week').addEventListener('click', () => {
  if (!clears().length) return toast('아직 체크한 보스가 없어요.');
  if (!confirm(`현재 캐릭터의 ${cycle === 'monthly' ? '이번 달' : '이번 주'} 처치 체크를 초기화할까요? 기본 보스 설정은 유지됩니다.`)) return;
  records()[periodKey()] = []; save(); renderTotals(); renderBosses(); toast('선택한 기간의 체크를 초기화했어요.');
});
function openRoutine() {
  recommendedSettings = undefined;
  routineDraft = profile().routine.filter(id => bosses.some(b => b.id === id && bossCycle(b) !== 'legacy'));
  $('#routine-recommend').disabled = !Number.isInteger(profile().character.level);
  renderRoutine(); $('#routine-dialog').showModal();
}
function renderRoutine() {
  $('#routine-selected').textContent = `${routineDraft.length} / ${MAX_WEEKLY_BOSSES}마리 선택`;
  $('#routine-list').innerHTML = bosses.filter(b => bossCycle(b) !== 'legacy').sort((a, b) => bossIncome(a) - bossIncome(b)).map(b => {
    const pick = recommendedSettings?.[b.id];
    const tier = pick ? pick.tier : bossSetting(profile(), b).tier;
    return `<label class="routine-option"><input type="checkbox" value="${b.id}" ${routineDraft.includes(b.id) ? 'checked' : ''}>${bossPortrait(b, true)}<span>${b.name}</span><small data-tier="${esc(tier)}">${bossCycle(b) === 'monthly' ? '월간 · ' : ''}${esc(tier)}${pick && pick.party > 1 ? ` · ${pick.party}인` : ''}</small></label>`;
  }).join('');
  updateRoutineUi();
}
const weeklyDraft = () => routineDraft.filter(id => bosses.some(b => b.id === id && bossCycle(b) === 'weekly'));
function updateRoutineUi() {
  $('#routine-selected').textContent = `주간 ${weeklyDraft().length} / ${MAX_WEEKLY_BOSSES} · 월간 ${routineDraft.length - weeklyDraft().length}`;
  $('#save-routine').disabled = weeklyDraft().length > MAX_WEEKLY_BOSSES;
  document.querySelectorAll('#routine-list input').forEach(input => {
    const b = bosses.find(b => b.id === input.value);
    input.disabled = !input.checked && bossCycle(b) === 'weekly' && weeklyDraft().length >= MAX_WEEKLY_BOSSES;
  });
}
$('#edit-routine').addEventListener('click', openRoutine); $('#add-boss').addEventListener('click', openRoutine);
$('#routine-list').addEventListener('change', e => {
  if (e.target.checked && bossCycle(bosses.find(b => b.id === e.target.value)) === 'weekly' && weeklyDraft().length >= MAX_WEEKLY_BOSSES) { e.target.checked = false; return; }
  const next = new Set(routineDraft); e.target.checked ? next.add(e.target.value) : next.delete(e.target.value);
  routineDraft = [...next]; updateRoutineUi();
});
$('#routine-select-all').addEventListener('click', () => { routineDraft = [...new Set([...weeklyDraft(), ...bosses.filter(b => bossCycle(b) === 'weekly').map(b => b.id)])].slice(0, MAX_WEEKLY_BOSSES).concat(routineDraft.filter(id => bosses.some(b => b.id === id && bossCycle(b) === 'monthly'))); renderRoutine(); });
$('#routine-select-none').addEventListener('click', () => { routineDraft = []; renderRoutine(); });
$('#routine-recommend').addEventListener('click', () => {
  if (!Number.isInteger(profile().character.level)) return;
  const suggested = createProfile({ ...profile().character, source: 'manual' });
  routineDraft = suggested.routine;
  recommendedSettings = suggested.settings;
  renderRoutine();
  const duo = Object.values(suggested.settings).filter(s => s.party > 1).length;
  toast(profile().character.combatPower
    ? `전투력 기준으로 보스를 골랐어요.${duo ? ` ${duo}마리는 2인 기준 결정석 가격으로 계산해요.` : ''} 저장하면 적용됩니다.`
    : '레벨 기준 보스와 최고 난이도를 선택했어요. 전투력을 입력하면 1·2인격까지 맞춰요.');
});
$('#save-routine').addEventListener('click', () => {
  if (weeklyDraft().length > MAX_WEEKLY_BOSSES) return;
  if (recommendedSettings) {
    for (const id of routineDraft) {
      const pick = recommendedSettings[id];
      if (pick) profile().settings[id] = { ...profile().settings[id], tier: pick.tier, party: pick.party };
    }
  }
  profile().routine = [...routineDraft, ...profile().routine.filter(id => bosses.some(b => b.id === id && bossCycle(b) === 'legacy'))]; save(); render(); $('#routine-dialog').close(); toast('기본 보스 설정을 저장했어요. 다음 주에도 이어집니다.');
});
$('#previous-characters').addEventListener('click', () => {
  const tabs = $('#character-tabs');
  tabs.scrollBy({ left: -Math.max(100, tabs.clientWidth * 0.8), behavior: 'smooth' });
});
$('#next-characters').addEventListener('click', () => {
  const tabs = $('#character-tabs');
  tabs.scrollBy({ left: Math.max(100, tabs.clientWidth * 0.8), behavior: 'smooth' });
});
$('#character-tabs').addEventListener('scroll', updateCharacterNavigation);
new ResizeObserver(updateCharacterNavigation).observe($('#character-tabs'));
$('#character-tabs').addEventListener('click', e => {
  const button = e.target.closest('[data-character]'); if (!button) return;
  state.active = button.dataset.character; save(); render();
});
let orderDraft = [];
function renderOrderEditor() {
  $('#character-order-list').innerHTML = orderDraft.map((id, i) => `<div class="order-row"><span>${esc(state.profiles[id].character.name)}</span><button type="button" class="button outline" data-order-index="${i}" data-direction="-1" ${i === 0 ? 'disabled' : ''} aria-label="${esc(state.profiles[id].character.name)} 앞으로 이동">↑</button><button type="button" class="button outline" data-order-index="${i}" data-direction="1" ${i === orderDraft.length - 1 ? 'disabled' : ''} aria-label="${esc(state.profiles[id].character.name)} 뒤로 이동">↓</button></div>`).join('');
}
$('#edit-character-order').addEventListener('click', () => {
  orderDraft = [...characterOrder()]; renderOrderEditor(); $('#character-order-dialog').showModal();
});
$('#character-order-list').addEventListener('click', e => {
  const button = e.target.closest('[data-order-index]'); if (!button) return;
  const index = Number(button.dataset.orderIndex), target = index + Number(button.dataset.direction);
  if (target < 0 || target >= orderDraft.length) return;
  [orderDraft[index], orderDraft[target]] = [orderDraft[target], orderDraft[index]];
  renderOrderEditor();
});
$('#save-character-order').addEventListener('click', () => {
  state.characterOrder = [...orderDraft]; save(); renderCharacter();
  $('#character-order-dialog').close(); toast('캐릭터 순서를 저장했어요.');
});
$('#meso-rate').addEventListener('input', e => {
  if (!e.target.validity.valid) return;
  state.mesoRate = e.target.value === '' ? null : Number(e.target.value);
  save(); renderTotals();
});
$('#monthly-weeks').addEventListener('change', e => {
  state.monthlyWeeks = Number(e.target.value);
  save(); renderTotals();
});
function autoSelect(profile) {
  // 전투력이 들어오면 잡을 수 있는 보스만 남기고 난이도·인원을 다시 맞춘다. 직접 수정한 가격과 메모는 유지한다.
  const suggested = createProfile({ ...profile.character, source: 'manual' });
  profile.routine = suggested.routine;
  for (const [id, pick] of Object.entries(suggested.settings)) {
    profile.settings[id] = { ...profile.settings[id], tier: pick.tier, party: pick.party, prices: profile.settings[id]?.prices || {}, note: profile.settings[id]?.note || '' };
  }
  return profile;
}
function addCharacter(character) {
  // 같은 이름의 직접 등록 기록은 실제 조회로 전환해도 유지한다.
  const existing = Object.entries(state.profiles).find(([, p]) => p.character.name === character.name && p.character.source !== 'demo');
  if (existing) {
    state.active = existing[0];
    const current = state.profiles[state.active];
    const previousPower = current.character.combatPower;
    let merged = null;
    if (character.source === 'nexon') {
      // 조회 값으로 갱신하되, 전투력은 저장된 값과 최근 7일 최고 중 높은 쪽을 남긴다.
      merged = mergeFetchedCharacter(current.character, character);
      current.character = merged.character;
    } else {
      // 직접 입력한 전투력은 사용자가 정한 값이므로 그대로 저장한다(낮추는 것도 허용). 값이 그대로면 조회 기준일은 유지한다.
      current.character = applyManualCharacter(current.character, { level: character.level, combatPower: character.combatPower });
    }
    // 전투력이 바뀐 경우에만 자동 선택을 다시 적용한다.
    const powerChanged = Number.isInteger(current.character.combatPower) && current.character.combatPower !== previousPower;
    if (powerChanged) autoSelect(current);
    removeDemoProfiles(); save(); render(); $('#character-dialog').close();
    if (merged?.keptExisting && merged.fetchedCombatPower) {
      toast(`${character.name}: 저장된 전투력 ${powerLabel(merged.combatPower)}이 더 높아 그대로 유지했어요. Nexon 최근 7일 최고는 ${powerLabel(merged.fetchedCombatPower)}였어요.`);
    } else if (powerChanged) {
      toast(`${character.name}의 전투력 ${powerLabel(current.character.combatPower)} 기준으로 보스를 다시 선택했어요.`);
    } else {
      toast(`${character.name}의 기록을 불러왔어요.`);
    }
    return;
  } else {
    state.active = character.id; state.profiles[state.active] = createProfile(character);
  }
  removeDemoProfiles();
  save(); render(); $('#character-dialog').close(); toast(`${character.name}의 기록을 불러왔어요.`);
}
function openCharacterDialog(power = '') {
  $('#lookup-status').textContent = '';
  $('#character-name').value = '';
  $('#character-level').value = '';
  $('#character-power').value = power;
  $('#character-dialog').showModal();
}
$('#add-character').addEventListener('click', () => openCharacterDialog());
$('#character-form').addEventListener('submit', e => {
  e.preventDefault();
  const name = $('#character-name').value.trim();
  if (!name) { $('#character-name').focus(); $('#lookup-status').textContent = '직접 등록할 캐릭터 이름을 입력해 주세요.'; return; }
  const level = $('#character-level').value === '' ? undefined : Number($('#character-level').value);
  const powerText = $('#character-power').value.trim();
  const combatPower = powerText ? parsePower(powerText) : undefined;
  if (powerText && !combatPower) { $('#character-power').focus(); $('#lookup-status').textContent = '전투력은 1억 2400만, 8500만, 124000000처럼 입력해 주세요.'; return; }
  addCharacter({ id: `manual:${name}`, name, level, combatPower, source: 'manual' });
});
function updateApiUi() {
  const connected = Boolean(nexonApiKey);
  $('#api-settings').innerHTML = `${connected ? ICON_CHECK_CIRCLE : ICON_KEY}${connected ? 'Nexon API 연결됨' : 'Nexon API 연결'}`;
  $('#api-settings').classList.toggle('connected', connected);
  $('#api-lookup-hint').textContent = connected ? '이 브라우저에 저장된 키로 연결돼 있어요.' : '먼저 Nexon API를 연결해 주세요.';
  $('#api-status').textContent = connected
    ? '이 브라우저에 저장된 키로 연결되어 있어요. 새 키를 입력하면 저장된 키를 바꿔요.'
    : '키는 이 브라우저의 localStorage에만 저장되고, 기록 내보내기(JSON)에는 들어가지 않아요.';
}
$('#api-settings').addEventListener('click', () => { $('#api-key').value = ''; updateApiUi(); $('#api-dialog').showModal(); });
$('#api-dialog').addEventListener('close', () => { $('#api-key').value = ''; });
$('#api-form').addEventListener('submit', e => {
  e.preventDefault();
  const enteredKey = $('#api-key').value.trim();
  if (!enteredKey) return;
  lookupController?.abort(); nexonApiKey = enteredKey;
  // 키는 이 브라우저의 localStorage에만 저장한다. 기록 내보내기 파일에는 넣지 않는다.
  const stored = saveApiKey(enteredKey);
  $('#api-key').value = '';
  $('#api-dialog').close(); updateApiUi();
  toast(stored ? 'API 키를 이 브라우저에 저장했어요. 새로고침해도 연결이 유지돼요.' : '이 브라우저에는 키를 저장하지 못했어요. 이번 탭에서만 사용할 수 있어요.');
});
$('#disconnect-api').addEventListener('click', () => {
  $('#api-key').value = '';
  lookupController?.abort(); nexonApiKey = '';
  const removed = clearApiKey();
  $('#api-dialog').close(); updateApiUi();
  toast(removed ? 'API 키를 이 브라우저에서 지웠어요.' : '이번 탭에서 키를 지웠어요. 브라우저에 남은 기존 키는 직접 삭제해 주세요.');
});
async function loadApiCharacter(name, inDialog = false) {
  if (!nexonApiKey) { toast('먼저 Nexon API 키를 연결해 주세요.'); return; }
  if (!name.trim()) { $('#character-name').focus(); $('#lookup-status').textContent = '캐릭터 이름을 입력해 주세요.'; return; }
  if (lookupController) return;
  lookupController = new AbortController();
  $('#lookup-button').disabled = true;
  const refresh = $('[data-refresh-character]');
  if (refresh) refresh.disabled = true;
  if (inDialog) $('#lookup-status').textContent = '캐릭터 사진과 정보를 불러오고 있어요…';
  try {
    const character = await fetchCharacter(name, nexonApiKey, { signal: lookupController.signal });
    if (lookupController.signal.aborted) return;
    addCharacter(character);
  } catch (error) {
    if (inDialog) $('#lookup-status').textContent = error.message;
    else toast(error.message);
  } finally {
    lookupController = undefined; $('#lookup-button').disabled = false;
    const currentRefresh = $('[data-refresh-character]'); if (currentRefresh) currentRefresh.disabled = false;
  }
}
$('#lookup-button').addEventListener('click', () => loadApiCharacter($('#character-name').value, true));
$('#character-card').addEventListener('click', e => {
  if (e.target.closest('[data-edit-power]')) {
    const c = profile().character;
    openCharacterDialog(c.combatPower ? powerInput(c.combatPower) : '');
    $('#character-name').value = c.name;
    $('#character-level').value = Number.isInteger(c.level) ? String(c.level) : '';
    return;
  }
  if (e.target.closest('[data-delete-character]')) {
    const id = state.active;
    const name = profile().character.name;
    if (!confirm(`${name} 캐릭터를 삭제할까요?\n이 캐릭터의 보스 설정, 동행 메모, 주간·월간 처치 기록이 함께 삭제됩니다.`)) return;
    lookupController?.abort();
    const order = [...characterOrder()], index = order.indexOf(id);
    delete state.profiles[id];
    state.characterOrder = order.filter(characterId => characterId !== id);
    if (state.characterOrder.length) {
      state.active = state.characterOrder[Math.min(index, state.characterOrder.length - 1)];
    } else {
      state.profiles.demo = createProfile(demo);
      state.active = 'demo'; state.characterOrder = ['demo'];
    }
    save(); render(); toast(`${name} 캐릭터를 삭제했어요.`);
    return;
  }
  if (e.target.closest('[data-refresh-character]')) loadApiCharacter(profile().character.name);
});
document.querySelectorAll('.close-dialog').forEach(b => b.addEventListener('click', () => b.closest('dialog').close()));
$('#export-data').addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([exportState(state)], { type: 'application/json' }));
  const a = document.createElement('a'); a.href = url; a.download = `maple-weekly-${key}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
});
// 열린 화면에서도 한국 시간 목요일 0시가 지나면 새 주의 기록으로 전환한다.
setInterval(() => {
  const next = weekKey(), nextMonth = monthKey();
  if (next !== key || nextMonth !== month) { key = next; month = nextMonth; render(); toast('새로운 기록 기간이 시작됐어요.'); }
}, 30000);
// 기존 저장 데이터에도 실제 캐릭터가 있으면 예시 프로필을 정리한다.
if (removeDemoProfiles()) save();
const reminders = createReminders({ getEvents: () => state.calendarEvents, toast });
const calendar = createCalendar({ getEvents: () => state.calendarEvents, setEvents: events => { state.calendarEvents = events; save(); reminders.sync(); }, toast });
$('#meso-rate').value = state.mesoRate ?? '';
$('#monthly-weeks').value = String(state.monthlyWeeks);
render();
updateApiUi();
if (storageError) toast('저장된 기록을 읽지 못했어요. 현재 화면은 데모입니다.');
// ?addEvent=1&date=2026-11-19&time=19:00&title=… 링크로 들어오면 일정을 바로 추가하고 주소를 정리한다.
function applyCalendarLink() {
  if (!hasCalendarLinkTrigger(location.search)) return;
  const result = parseCalendarLink(location.search, state.calendarEvents);
  if (result) {
    if (!result.duplicate) { state.calendarEvents = saveEvent(state.calendarEvents, result.event); save(); reminders.sync(); }
    selectCycle('calendar');
    calendar.focus(result.event.date);
    toast(result.duplicate ? '이미 보스 캘린더에 있는 일정이에요.' : `보스 캘린더에 '${result.event.title}' 일정을 추가했어요.`);
  } else {
    selectCycle('calendar');
    toast('일정 링크를 확인해 주세요. 날짜와 일정 이름이 필요해요.');
  }
  const url = new URL(location.href);
  for (const name of ['addEvent', 'title', 'date', 'time', 'memo', 'note']) url.searchParams.delete(name);
  history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
}
applyCalendarLink();
