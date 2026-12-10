/**
 * localStorageによる状態管理・時刻ユーティリティ
 */
import { RESTAURANTS_BY_ID, isRestPlanToken, extractRestId } from './restaurants.js';

export const STORAGE_KEY = 'tds_planner_state_v1';

export const DEFAULT_MUST_IDS = [
  'frozen_journey',
  'soaring',
  'journey_to_center',
  'toy_story_mania',
];

export const POPULAR_MUST_IDS = [
  'frozen_journey',
  'rapunzel_lantern',
  'peter_pan',
  'soaring',
  'toy_story_mania',
  'journey_to_center',
];

export const DEFAULT_SINGLE_RIDER_IDS = [
  'frozen_journey',
  'peter_pan',
  'indiana_jones',
  'raging_spirits',
];

const VALID_PRIORITIES = new Set(['must', 'want', 'skip']);
const VALID_STATUSES = new Set(['open', 'suspended', 'closed']);
const VALID_EVENT_CATEGORIES = new Set(['restaurant', 'show', 'break', 'other']);
const VALID_ORDER_MODES = new Set(['standby', 'mobile_order', 'priority_seating']);

function isValidPlanToken(token, validAttrIds) {
  if (validAttrIds.has(token)) return true;
  if (isRestPlanToken(token)) {
    return RESTAURANTS_BY_ID.has(extractRestId(token));
  }
  return false;
}

/**
 * "HH:MM" を深夜0時からの経過分に変換する
 * @param {string} hhmm
 * @param {number} fallback
 * @returns {number}
 */
export function timeToMin(hhmm, fallback = 540) {
  if (typeof hhmm !== 'string') return fallback;
  const match = hhmm.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return fallback;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 29 || m < 0 || m > 59) {
    return fallback;
  }
  return h * 60 + m;
}

/**
 * 経過分を "HH:MM" 形式へフォーマットする
 * @param {number} totalMin
 * @returns {string}
 */
export function minToTime(totalMin) {
  const safe = Math.max(0, Math.round(Number.isFinite(totalMin) ? totalMin : 0));
  const h = Math.floor(safe / 60) % 24;
  const m = safe % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * 現在のローカル時刻を "HH:MM" で返す
 * @returns {string}
 */
export function getNowHHMM() {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

/**
 * 初期状態を生成する
 * @param {Array<object>} attractions
 * @returns {object}
 */
export function createDefaultState(attractions = []) {
  const priorities = {};
  for (const attr of attractions) {
    priorities[attr.id] = DEFAULT_MUST_IDS.includes(attr.id) ? 'must' : 'want';
  }

  return {
    schemaVersion: 1,
    settings: {
      visitDate: '',
      entryTime: '09:00',
      leaveTime: '21:00',
      parkCloseTime: '21:00',
      dpaBudgetYen: 5000,
      dpaMaxCount: 3,
      useSingleRider: false,
      singleRiderIds: [...DEFAULT_SINGLE_RIDER_IDS],
      skipNightShowForRides: true,
      crowdMultiplier: 1.0,
      weather: 'sunny',
      priorities,
      planMode: 'auto',
      plannedOrder: [],
      basePlannedOrder: [],
      plannedRestModes: {},
    },
    fixedEvents: [],
    live: {
      active: false,
      currentTime: '09:00',
      currentArea: 'entrance',
      currentPos: null,
      completedIds: [],
      waitOverrides: {},
      statusOverrides: {},
      dpaStatusOverrides: {},
      restaurantWaitOverrides: {},
      restaurantStatusOverrides: {},
      lastImportedAt: '',
      dpas: [],
    },
  };
}

/**
 * HH:MM形式の文字列を正規化する
 * @param {unknown} val
 * @param {string} fallback
 * @returns {string}
 */
function sanitizeHHMM(val, fallback) {
  if (typeof val !== 'string') return fallback;
  const match = val.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return fallback;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return fallback;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * localStorageから状態を読み込み、マスタデータに合わせて安全に復元する
 * @param {Array<object>} attractions
 * @param {object} [areaNames]
 * @returns {object}
 */
export function loadState(attractions, areaNames = {}) {
  const base = createDefaultState(attractions);
  const validIds = new Set(attractions.map((a) => a.id));
  const validAreas = new Set(Object.keys(areaNames));

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return base;

    const s = parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : {};
    base.settings.visitDate = typeof s.visitDate === 'string' ? s.visitDate.slice(0, 10) : '';
    base.settings.entryTime = sanitizeHHMM(s.entryTime, base.settings.entryTime);
    base.settings.leaveTime = sanitizeHHMM(s.leaveTime, base.settings.leaveTime);
    base.settings.parkCloseTime = sanitizeHHMM(s.parkCloseTime, base.settings.parkCloseTime);

    const budget = Number(s.dpaBudgetYen);
    if (Number.isFinite(budget) && budget >= 0) {
      base.settings.dpaBudgetYen = Math.round(budget);
    }
    const maxCount = Number(s.dpaMaxCount);
    if (Number.isFinite(maxCount) && maxCount >= 0 && maxCount <= 20) {
      base.settings.dpaMaxCount = Math.round(maxCount);
    }
    base.settings.useSingleRider = Boolean(s.useSingleRider);
    if (Array.isArray(s.singleRiderIds)) {
      base.settings.singleRiderIds = [
        ...new Set(s.singleRiderIds.filter((id) => validIds.has(id))),
      ];
    }
    if (typeof s.skipNightShowForRides === 'boolean') {
      base.settings.skipNightShowForRides = s.skipNightShowForRides;
    }

    const mult = Number(s.crowdMultiplier);
    if ([0.7, 1.0, 1.3].includes(mult)) {
      base.settings.crowdMultiplier = mult;
    }

    if (s.weather === 'rain' || s.weather === 'sunny') {
      base.settings.weather = s.weather;
    }

    if (s.priorities && typeof s.priorities === 'object') {
      for (const id of validIds) {
        const p = s.priorities[id];
        if (VALID_PRIORITIES.has(p)) {
          base.settings.priorities[id] = p;
        }
      }
    }

    if (Array.isArray(s.plannedOrder)) {
      base.settings.plannedOrder = [
        ...new Set(s.plannedOrder.filter((id) => isValidPlanToken(id, validIds))),
      ];
    }
    if (Array.isArray(s.basePlannedOrder)) {
      base.settings.basePlannedOrder = [
        ...new Set(s.basePlannedOrder.filter((id) => isValidPlanToken(id, validIds))),
      ];
    }
    if (s.plannedRestModes && typeof s.plannedRestModes === 'object') {
      for (const [rid, mode] of Object.entries(s.plannedRestModes)) {
        if (RESTAURANTS_BY_ID.has(rid) && VALID_ORDER_MODES.has(mode)) {
          base.settings.plannedRestModes[rid] = mode;
        }
      }
    }
    base.settings.planMode =
      s.planMode === 'planned' && base.settings.plannedOrder.length > 0 ? 'planned' : 'auto';

    if (Array.isArray(parsed.fixedEvents)) {
      base.fixedEvents = parsed.fixedEvents
        .filter((ev) => ev && typeof ev === 'object')
        .map((ev, idx) => {
          const start = sanitizeHHMM(ev.startTime, '12:00');
          const end = sanitizeHHMM(ev.endTime, '12:45');
          const area =
            typeof ev.area === 'string' && (validAreas.size === 0 || validAreas.has(ev.area))
              ? ev.area
              : 'mediterranean_harbor';
          return {
            id: typeof ev.id === 'string' && ev.id ? ev.id : `evt_${Date.now()}_${idx}`,
            title: typeof ev.title === 'string' && ev.title.trim() ? ev.title.trim() : '固定予定',
            area,
            startTime: start,
            endTime: timeToMin(end) > timeToMin(start) ? end : minToTime(timeToMin(start) + 30),
            category: VALID_EVENT_CATEGORIES.has(ev.category) ? ev.category : 'other',
            restaurantId: typeof ev.restaurantId === 'string' && ev.restaurantId ? ev.restaurantId : null,
            orderMode: ['standby', 'mobile_order', 'priority_seating'].includes(ev.orderMode)
              ? ev.orderMode
              : 'standby',
          };
        });
    }

    const l = parsed.live && typeof parsed.live === 'object' ? parsed.live : {};
    base.live.active = Boolean(l.active);
    base.live.currentTime = sanitizeHHMM(l.currentTime, base.settings.entryTime);
    base.live.currentArea =
      typeof l.currentArea === 'string' && (validAreas.size === 0 || validAreas.has(l.currentArea))
        ? l.currentArea
        : 'entrance';

    if (Array.isArray(l.completedIds)) {
      base.live.completedIds = [...new Set(l.completedIds.filter((id) => isValidPlanToken(id, validIds)))];
    }

    if (l.waitOverrides && typeof l.waitOverrides === 'object') {
      for (const [id, val] of Object.entries(l.waitOverrides)) {
        if (!validIds.has(id)) continue;
        const num = Number(val);
        if (Number.isFinite(num) && num >= 0 && num <= 600) {
          base.live.waitOverrides[id] = Math.round(num);
        }
      }
    }

    if (l.statusOverrides && typeof l.statusOverrides === 'object') {
      for (const [id, st] of Object.entries(l.statusOverrides)) {
        if (!validIds.has(id)) continue;
        if (VALID_STATUSES.has(st) && st !== 'open') {
          base.live.statusOverrides[id] = st;
        }
      }
    }

    if (l.dpaStatusOverrides && typeof l.dpaStatusOverrides === 'object') {
      for (const [id, st] of Object.entries(l.dpaStatusOverrides)) {
        if (!validIds.has(id)) continue;
        if (st === 'sold_out' || st === 'available') {
          base.live.dpaStatusOverrides[id] = st;
        }
      }
    }

    if (l.restaurantWaitOverrides && typeof l.restaurantWaitOverrides === 'object') {
      for (const [id, val] of Object.entries(l.restaurantWaitOverrides)) {
        if (!id) continue;
        const num = Number(val);
        if (Number.isFinite(num) && num >= 0 && num <= 300) {
          base.live.restaurantWaitOverrides[id] = Math.round(num);
        }
      }
    }

    if (l.restaurantStatusOverrides && typeof l.restaurantStatusOverrides === 'object') {
      for (const [id, st] of Object.entries(l.restaurantStatusOverrides)) {
        if (!id) continue;
        if (st === 'closed') {
          base.live.restaurantStatusOverrides[id] = 'closed';
        }
      }
    }

    if (typeof l.lastImportedAt === 'string') {
      base.live.lastImportedAt = l.lastImportedAt.slice(0, 10);
    }

    if (l.currentPos && typeof l.currentPos === 'object') {
      const p = l.currentPos;
      if (
        Number.isFinite(p.lat) &&
        Number.isFinite(p.lng) &&
        Number.isFinite(p.x) &&
        Number.isFinite(p.y) &&
        ['gps', 'pin', 'area'].includes(p.source)
      ) {
        base.live.currentPos = {
          lat: p.lat,
          lng: p.lng,
          x: p.x,
          y: p.y,
          source: p.source,
          label: typeof p.label === 'string' ? p.label : '',
          accuracyM: Number.isFinite(p.accuracyM) ? Math.round(p.accuracyM) : null,
        };
      }
    }

    if (Array.isArray(l.dpas)) {
      base.live.dpas = l.dpas
        .filter((d) => d && typeof d === 'object' && validIds.has(d.attractionId))
        .map((d, idx) => {
          const purchasedAt = sanitizeHHMM(d.purchasedAt, '09:00');
          const startTime = sanitizeHHMM(d.startTime, '11:00');
          const endTime = sanitizeHHMM(d.endTime, minToTime(timeToMin(startTime) + 60));
          const priceNum = Number(d.price);
          return {
            id: typeof d.id === 'string' && d.id ? d.id : `dpa_${Date.now()}_${idx}`,
            attractionId: d.attractionId,
            purchasedAt,
            startTime,
            endTime:
              timeToMin(endTime) > timeToMin(startTime)
                ? endTime
                : minToTime(timeToMin(startTime) + 60),
            price: Number.isFinite(priceNum) && priceNum >= 0 ? Math.round(priceNum) : 0,
            used: Boolean(d.used),
          };
        });
    }

    return base;
  } catch {
    return base;
  }
}

/**
 * 状態をlocalStorageへ保存する
 * @param {object} state
 */
export function saveState(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ストレージ容量超過やプライベートモード時は無視
  }
}

/**
 * 当日データのみリセットし、事前計画モードへ戻す
 * @param {object} state
 * @returns {object}
 */
export function resetLiveState(state) {
  return {
    ...state,
    live: {
      active: false,
      currentTime: state.settings.entryTime,
      currentArea: 'entrance',
      currentPos: null,
      completedIds: [],
      waitOverrides: {},
      statusOverrides: {},
      dpaStatusOverrides: {},
      restaurantWaitOverrides: {},
      restaurantStatusOverrides: {},
      lastImportedAt: '',
      dpas: [],
    },
  };
}

/**
 * 全データを初期化してデフォルト状態を返す
 * @param {Array<object>} attractions
 * @returns {object}
 */
export function resetAllState(attractions) {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
  return createDefaultState(attractions);
}
