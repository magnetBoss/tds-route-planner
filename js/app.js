/**
 * アプリケーションエントリーポイント
 * マスタデータ読み込み・状態管理・最適化ループの結合
 */
import {
  POPULAR_MUST_IDS,
  DEFAULT_SINGLE_RIDER_IDS,
  timeToMin,
  minToTime,
  getNowHHMM,
  loadState,
  saveState,
  resetLiveState,
  resetAllState,
} from './storage.js';
import { optimize } from './optimizer.js';
import { parseBulkLiveInput } from './tdrStats.js';
import { ATTRACTION_COORDS, RESTAURANT_COORDS, latLngToMapXY } from './parkMap.js';
import { RESTAURANTS, getRestaurantById } from './restaurants.js';
import { createUI } from './ui.js';

async function bootstrap() {
  let attractionsData;
  let distancesData;

  try {
    const [attrRes, distRes] = await Promise.all([
      fetch('./data/attractions.json'),
      fetch('./data/area_distances.json'),
    ]);
    if (!attrRes.ok || !distRes.ok) {
      throw new Error(`HTTP error (${attrRes.status} / ${distRes.status})`);
    }
    [attractionsData, distancesData] = await Promise.all([attrRes.json(), distRes.json()]);
  } catch (err) {
    const errBox = document.getElementById('load-error');
    if (errBox) {
      errBox.hidden = false;
      errBox.innerHTML = `
        <h2 class="card-title" style="color:#991b1b;">マスタデータの読み込みに失敗しました</h2>
        <p style="margin:0 0 8px; font-size:0.84rem;">
          <code>fetch()</code> を使用しているため、HTMLファイルを直接開く（<code>file://</code>）とブラウザの制限により動作しません。
        </p>
        <p style="margin:0; font-size:0.82rem;">
          プロジェクトフォルダで <code>python -m http.server 8000</code> 等の簡易HTTPサーバーを起動し、<code>http://localhost:8000/</code> からアクセスしてください。<br />
          詳細: ${String(err?.message || err)}
        </p>
      `;
    }
    return;
  }

  const attractions = attractionsData.attractions || [];
  const validAttrIds = new Set(attractions.map((a) => a.id));
  let state = loadState(attractions, distancesData.area_names);
  let ui = null;

  function ensureLiveActiveOnEdit() {
    if (!state.live.active) {
      state.live.active = true;
      ui?.showToast('当日モードを有効にしました');
    }
  }

  function commit({ persist = true, preserveLiveDom = false, preserveSettingsDom = false } = {}) {
    if (persist) saveState(state);
    const result = optimize(state, attractionsData, distancesData);
    ui.renderAll(state, result, { preserveLiveDom, preserveSettingsDom });
  }

  const actions = {
    rerenderOnly() {
      commit({ persist: false });
    },

    toggleLiveMode() {
      state.live.active = !state.live.active;
      ui.showToast(state.live.active ? '当日モードをONにしました' : '事前計画モードに戻しました');
      commit();
    },

    enableLiveMode() {
      state.live.active = true;
      commit();
    },

    setLiveActive(active) {
      state.live.active = Boolean(active);
      commit();
    },

    setCurrentTime(hhmm) {
      if (!hhmm) return;
      ensureLiveActiveOnEdit();
      state.live.currentTime = hhmm;
      commit();
    },

    setCurrentArea(areaId) {
      ensureLiveActiveOnEdit();
      state.live.currentArea = areaId;
      state.live.currentPos = null;
      commit();
    },

    setCurrentMapPosition(pos) {
      ensureLiveActiveOnEdit();
      state.live.currentArea = pos.areaId;
      state.live.currentPos = {
        lat: pos.lat,
        lng: pos.lng,
        x: pos.x,
        y: pos.y,
        source: pos.source,
        label: pos.label,
        accuracyM: pos.accuracyM ?? null,
      };
      commit();
    },

    clearCurrentMapPosition() {
      state.live.currentPos = null;
      commit();
    },

    toggleCompleted(attrId) {
      ensureLiveActiveOnEdit();
      const idx = state.live.completedIds.indexOf(attrId);
      if (idx >= 0) {
        state.live.completedIds.splice(idx, 1);
      } else {
        state.live.completedIds.push(attrId);
      }
      commit();
    },

    completeAttractionAndMove(attrId) {
      ensureLiveActiveOnEdit();
      if (!state.live.completedIds.includes(attrId)) {
        state.live.completedIds.push(attrId);
      }
      const attr = attractions.find((a) => a.id === attrId);
      if (attr) {
        state.live.currentArea = attr.area;
        const coord = ATTRACTION_COORDS[attr.id];
        if (coord) {
          const xy = latLngToMapXY(coord.lat, coord.lng);
          state.live.currentPos = {
            lat: coord.lat,
            lng: coord.lng,
            x: xy.x,
            y: xy.y,
            source: 'pin',
            label: `${attr.name}付近`,
            accuracyM: null,
          };
        } else {
          state.live.currentPos = null;
        }
      }
      commit();
    },

    setWaitOverride(attrId, rawValue) {
      ensureLiveActiveOnEdit();
      const trimmed = String(rawValue ?? '').trim();
      if (trimmed === '') {
        delete state.live.waitOverrides[attrId];
      } else {
        const num = Number(trimmed);
        if (Number.isFinite(num) && num >= 0 && num <= 600) {
          state.live.waitOverrides[attrId] = Math.round(num);
        }
      }
      commit({ preserveLiveDom: true });
    },

    clearWaitOverrides() {
      ensureLiveActiveOnEdit();
      state.live.waitOverrides = {};
      state.live.dpaStatusOverrides = {};
      state.live.restaurantWaitOverrides = {};
      state.live.restaurantStatusOverrides = {};
      state.live.lastImportedAt = '';
      commit();
    },

    setRestaurantWaitOverride(restId, rawValue) {
      ensureLiveActiveOnEdit();
      const trimmed = String(rawValue ?? '').trim();
      if (trimmed === '') {
        delete state.live.restaurantWaitOverrides[restId];
      } else {
        const num = Number(trimmed);
        if (Number.isFinite(num) && num >= 0 && num <= 300) {
          state.live.restaurantWaitOverrides[restId] = Math.round(num);
        }
      }
      commit({ preserveLiveDom: true });
    },

    setRestaurantStatusOverride(restId, status) {
      ensureLiveActiveOnEdit();
      if (status === 'open') {
        delete state.live.restaurantStatusOverrides[restId];
      } else {
        state.live.restaurantStatusOverrides[restId] = 'closed';
      }
      commit();
    },

    setStatusOverride(attrId, status) {
      ensureLiveActiveOnEdit();
      if (status === 'open') {
        delete state.live.statusOverrides[attrId];
      } else {
        state.live.statusOverrides[attrId] = status;
      }
      commit();
    },

    setDpaStatusOverride(attrId, dpaStatus) {
      ensureLiveActiveOnEdit();
      if (dpaStatus === 'sold_out' || dpaStatus === 'available') {
        state.live.dpaStatusOverrides[attrId] = dpaStatus;
      }
      commit();
    },

    importBulkLive(rawText) {
      const parsed = parseBulkLiveInput(rawText, attractions, RESTAURANTS);
      if (!parsed.ok) {
        return parsed;
      }

      for (const [id, waitVal] of Object.entries(parsed.waitOverrides)) {
        state.live.waitOverrides[id] = waitVal;
      }
      for (const [id, st] of Object.entries(parsed.statusOverrides)) {
        if (st === 'open') {
          delete state.live.statusOverrides[id];
        } else {
          state.live.statusOverrides[id] = st;
        }
      }
      for (const [id, dst] of Object.entries(parsed.dpaStatusOverrides)) {
        state.live.dpaStatusOverrides[id] = dst;
      }
      for (const [id, rWait] of Object.entries(parsed.restaurantWaitOverrides || {})) {
        state.live.restaurantWaitOverrides[id] = rWait;
      }
      for (const [id, rSt] of Object.entries(parsed.restaurantStatusOverrides || {})) {
        if (rSt === 'open') {
          delete state.live.restaurantStatusOverrides[id];
        } else {
          state.live.restaurantStatusOverrides[id] = 'closed';
        }
      }

      state.live.lastImportedAt = getNowHHMM();
      ensureLiveActiveOnEdit();
      commit();
      return parsed;
    },

    addDpa({ attractionId, purchasedAt, startTime, endTime, price }) {
      ensureLiveActiveOnEdit();
      const safeEnd =
        timeToMin(endTime) > timeToMin(startTime)
          ? endTime
          : minToTime(timeToMin(startTime) + 60);
      state.live.dpas.push({
        id: `dpa_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        attractionId,
        purchasedAt,
        startTime,
        endTime: safeEnd,
        price: Math.max(0, Math.round(price)),
        used: false,
      });
      commit();
    },

    toggleDpaUsed(dpaId) {
      ensureLiveActiveOnEdit();
      const target = state.live.dpas.find((d) => d.id === dpaId);
      if (target) {
        target.used = !target.used;
        if (target.used && !state.live.completedIds.includes(target.attractionId)) {
          state.live.completedIds.push(target.attractionId);
        }
        commit();
      }
    },

    deleteDpa(dpaId) {
      ensureLiveActiveOnEdit();
      state.live.dpas = state.live.dpas.filter((d) => d.id !== dpaId);
      commit();
    },

    updateSetting(key, value) {
      state.settings[key] = value;
      if (key === 'entryTime' && !state.live.active) {
        state.live.currentTime = value;
      }
      commit({ preserveSettingsDom: true });
    },

    setCrowdMultiplier(mult) {
      state.settings.crowdMultiplier = mult;
      commit();
    },

    setWeather(weather) {
      state.settings.weather = weather === 'rain' ? 'rain' : 'sunny';
      commit();
    },

    toggleSingleRider(enabled) {
      state.settings.useSingleRider = Boolean(enabled);
      if (!Array.isArray(state.settings.singleRiderIds)) {
        state.settings.singleRiderIds = [...DEFAULT_SINGLE_RIDER_IDS];
      }
      commit();
    },

    toggleSingleRiderFacility(attrId) {
      const current = Array.isArray(state.settings.singleRiderIds)
        ? [...state.settings.singleRiderIds]
        : [...DEFAULT_SINGLE_RIDER_IDS];
      const idx = current.indexOf(attrId);
      if (idx >= 0) current.splice(idx, 1);
      else current.push(attrId);
      state.settings.singleRiderIds = current;
      commit();
    },

    enableAllSingleRider() {
      state.settings.useSingleRider = true;
      state.settings.singleRiderIds = attractions
        .filter((a) => a.single_rider)
        .map((a) => a.id);
      commit();
    },

    toggleSkipNightShow(enabled) {
      state.settings.skipNightShowForRides = Boolean(enabled);
      commit();
    },

    expandDpaByOne(addedBudget = 2500) {
      state.settings.dpaMaxCount = (state.settings.dpaMaxCount ?? 0) + 1;
      state.settings.dpaBudgetYen = (state.settings.dpaBudgetYen ?? 0) + addedBudget;
      commit();
    },

    quickRegisterProposedDpa({ attractionId, startTime, endTime, price }) {
      ensureLiveActiveOnEdit();
      const purchasedAt = state.live.currentTime || getNowHHMM();
      state.live.dpas.push({
        id: `dpa_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        attractionId,
        purchasedAt,
        startTime,
        endTime,
        price: Math.max(0, Math.round(price)),
        used: false,
      });
      commit();
    },

    reopenAttraction(attrId) {
      ensureLiveActiveOnEdit();
      delete state.live.statusOverrides[attrId];
      commit();
    },

    addOffPeakMeal() {
      const slots = [
        { startTime: '11:00', endTime: '11:45', label: '早めランチ（ピーク回避）' },
        { startTime: '13:45', endTime: '14:30', label: '遅めランチ（ピーク回避）' },
        { startTime: '17:00', endTime: '17:45', label: '早めディナー（ピーク回避）' },
      ];
      const chosenSlot = slots.find((slot) => {
        const s1 = timeToMin(slot.startTime);
        const e1 = timeToMin(slot.endTime);
        return !(state.fixedEvents || []).some((ev) => {
          const s2 = timeToMin(ev.startTime);
          const e2 = timeToMin(ev.endTime);
          return !(e1 <= s2 || s1 >= e2);
        });
      });
      if (!chosenSlot) {
        return { ok: false, error: '食事向きの空き時間枠（11:00 / 13:45 / 17:00）がすでに埋まっています' };
      }
      const res = optimize(state, attractionsData, distancesData, { skipTips: true });
      const targetMin = timeToMin(chosenSlot.startTime);
      let area = 'mediterranean_harbor';
      for (const item of res.timeline) {
        if (item.startMin <= targetMin && item.endMin >= targetMin) {
          area = item.attraction?.area || item.toArea || item.area || area;
          break;
        }
      }
      const areaRests = RESTAURANTS.filter((r) => r.area === area && r.mobileOrder);
      const fallbackRests = RESTAURANTS.filter((r) => r.area === area);
      const pickedRest = areaRests[0] || fallbackRests[0] || RESTAURANTS.find((r) => r.id === 'zambini_brothers') || null;
      const orderMode = pickedRest?.mobileOrder ? 'mobile_order' : 'standby';

      state.fixedEvents.push({
        id: `evt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        title: pickedRest ? `${pickedRest.name}` : chosenSlot.label,
        category: 'restaurant',
        area: pickedRest?.area || area,
        restaurantId: pickedRest?.id || null,
        orderMode,
        startTime: chosenSlot.startTime,
        endTime: chosenSlot.endTime,
      });
      commit();
      return { ok: true, slot: chosenSlot, area: pickedRest?.area || area, restaurant: pickedRest };
    },

    quickAddRestaurantEvent(restId, orderMode = null) {
      const rest = getRestaurantById(restId);
      if (!rest) return { ok: false };
      const nowMin = state.live.active ? timeToMin(state.live.currentTime) : 690;
      const startMin = Math.max(nowMin + 10, 630);
      const startTime = minToTime(startMin);
      const endTime = minToTime(startMin + (rest.mealDurationMin || 35) + 10);
      const resolvedMode =
        orderMode || (rest.mobileOrder ? 'mobile_order' : rest.prioritySeating ? 'priority_seating' : 'standby');
      state.fixedEvents.push({
        id: `evt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        title: rest.name,
        category: 'restaurant',
        area: rest.area,
        restaurantId: rest.id,
        orderMode: resolvedMode,
        startTime,
        endTime,
      });
      commit();
      return { ok: true, restaurant: rest, startTime, endTime };
    },

    switchEventToMobileOrder(eventId) {
      const ev = (state.fixedEvents || []).find((e) => e.id === eventId);
      if (ev) {
        ev.orderMode = 'mobile_order';
        commit();
      }
    },

    moveToRestaurant(restId) {
      ensureLiveActiveOnEdit();
      const rest = getRestaurantById(restId);
      const coord = RESTAURANT_COORDS[restId];
      if (rest && coord) {
        state.live.currentArea = rest.area;
        state.live.currentPos = {
          lat: coord.lat,
          lng: coord.lng,
          x: coord.x,
          y: coord.y,
          source: 'pin',
          label: `${rest.name}付近`,
          accuracyM: null,
        };
        commit();
      }
    },

    setPriority(attrId, priority) {
      state.settings.priorities[attrId] = priority;
      commit();
    },

    applyPriorityPreset(preset) {
      for (const attr of attractions) {
        if (preset === 'popular') {
          state.settings.priorities[attr.id] = POPULAR_MUST_IDS.includes(attr.id) ? 'must' : 'want';
        } else if (preset === 'all_skip') {
          state.settings.priorities[attr.id] = 'skip';
        } else if (preset === 'all_want') {
          state.settings.priorities[attr.id] = 'want';
        }
      }
      commit();
    },

    addFixedEvent({ title, category, area, startTime, endTime, restaurantId = null, orderMode = 'standby' }) {
      state.fixedEvents.push({
        id: `evt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        title,
        category,
        area,
        restaurantId,
        orderMode,
        startTime,
        endTime,
      });
      commit();
    },

    deleteFixedEvent(eventId) {
      state.fixedEvents = state.fixedEvents.filter((ev) => ev.id !== eventId);
      commit();
    },

    resetLive() {
      state = resetLiveState(state);
      commit();
    },

    resetAll() {
      state = resetAllState(attractions);
      commit();
    },
  };

  ui = createUI({ attractionsData, distancesData, actions });
  commit({ persist: false });
}

bootstrap();
