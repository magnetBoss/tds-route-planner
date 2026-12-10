/**
 * 東京ディズニーシー ルート最適化・レコメンドエンジン
 */
import { timeToMin, minToTime } from './storage.js';
import { getAttractionStats, predictDpaSelloutMin } from './tdrStats.js';
import { findShortestRoute } from './parkMap.js';
import {
  RESTAURANTS,
  RESTAURANTS_BY_ID,
  getRestaurantById,
  getRestaurantWaitInfo,
  isRestPlanToken,
  extractRestId,
  getDefaultRestOrderMode,
} from './restaurants.js';

const DPA_WAIT_MIN = 10;
const MIN_DPA_PRICE = 1500;
const NEAR_TERM_WINDOW_MIN = 60;
const MAX_SIMULATION_STEPS = 80;

/**
 * 分単位の時刻から base_wait_by_hour 用キー ("09"〜"20") を返す
 * @param {number} min
 * @returns {string}
 */
export function getHourKey(min) {
  const hour = Math.max(9, Math.min(20, Math.floor(min / 60)));
  return String(hour).padStart(2, '0');
}

/**
 * 天候による待ち時間補正係数を返す（雨天時は屋内施設が混み、屋外施設が空く傾向を反映）
 * @param {string} attrId
 * @param {string} weather
 * @returns {number}
 */
export function getWeatherMultiplier(attrId, weather) {
  if (weather !== 'rain') return 1.0;
  return getAttractionStats(attrId).indoor ? 1.12 : 0.75;
}

/**
 * 当日の入力済み待ち時間から、パーク全体の混雑ズレを自動キャリブレーションする
 * @param {object} state
 * @param {Array<object>} attractions
 * @param {number} currentMin
 */
export function computeLiveCrowdCalibration(state, attractions, currentMin) {
  if (!state.live.active) {
    return { active: false, sampleCount: 0, factor: 1.0, avgDiffMin: 0 };
  }

  const hourKey = getHourKey(currentMin);
  const crowdMult = state.settings.crowdMultiplier ?? 1.0;
  const weather = state.settings.weather || 'sunny';

  let sampleCount = 0;
  let weightSum = 0;
  let weightedRatioSum = 0;
  let weightedDiffSum = 0;

  for (const attr of attractions) {
    const status = state.live.statusOverrides?.[attr.id] ?? 'open';
    if (status !== 'open') continue;

    const actual = state.live.waitOverrides?.[attr.id];
    if (typeof actual !== 'number' || !Number.isFinite(actual) || actual < 0) continue;

    const baseWait = attr.base_wait_by_hour?.[hourKey] ?? 30;
    const baseline = baseWait * crowdMult * getWeatherMultiplier(attr.id, weather);
    if (baseline < 15) continue;

    const weight = getAttractionStats(attr.id).calibrationWeight ?? 1.0;
    const ratio = actual / baseline;
    const diff = actual - baseline;

    sampleCount += 1;
    weightSum += weight;
    weightedRatioSum += ratio * weight;
    weightedDiffSum += diff * weight;
  }

  if (sampleCount < 2 || weightSum <= 0) {
    return { active: false, sampleCount, factor: 1.0, avgDiffMin: 0 };
  }

  const rawRatio = weightedRatioSum / weightSum;
  const conf = Math.min(0.85, 0.45 + sampleCount * 0.08);
  const factor = Math.max(0.65, Math.min(1.45, 1 + conf * (rawRatio - 1)));
  const avgDiffMin = Math.round(weightedDiffSum / weightSum);

  return {
    active: true,
    sampleCount,
    factor: Number(factor.toFixed(2)),
    avgDiffMin,
  };
}

/**
 * 指定アトラクションでシングルライダー設定が有効か判定する
 */
export function isSingleRiderEnabledFor(state, attr) {
  if (!state.settings.useSingleRider || !attr.single_rider) return false;
  if (!Array.isArray(state.settings.singleRiderIds)) return true;
  return state.settings.singleRiderIds.includes(attr.id);
}

/**
 * 夜のハーバーショー時間帯（19時台）の裏回りによる待ち時間減少係数
 */
function getNightShowMultiplier(attr, arrivalMin, state) {
  if (state.settings.skipNightShowForRides === false) return 1.0;
  if (attr.area === 'mediterranean_harbor') return 1.0;
  if (arrivalMin < 1140 || arrivalMin >= 1195) return 1.0;
  const watchesShow = (state.fixedEvents || []).some((ev) => {
    if (ev.category !== 'show') return false;
    const s = timeToMin(ev.startTime);
    const e = timeToMin(ev.endTime);
    return !(e <= 1125 || s >= 1200);
  });
  return watchesShow ? 1.0 : 0.85;
}

/**
 * 指定時刻における待ち時間情報を算出する
 * @param {object} attr
 * @param {number} arrivalMin
 * @param {object} state
 * @param {boolean} isNearTerm
 * @param {object} [calibration]
 */
export function getWaitInfo(attr, arrivalMin, state, isNearTerm = true, calibration = null) {
  const hourKey = getHourKey(arrivalMin);
  const baseWait = attr.base_wait_by_hour?.[hourKey] ?? 30;
  const weatherMult = getWeatherMultiplier(attr.id, state.settings.weather || 'sunny');
  const nightShowMult = getNightShowMultiplier(attr, arrivalMin, state);
  const baselineExpected = Math.round(
    baseWait * (state.settings.crowdMultiplier ?? 1.0) * weatherMult * nightShowMult
  );
  const calibratedExpected = calibration?.active
    ? Math.max(5, Math.round(baselineExpected * calibration.factor))
    : baselineExpected;

  const overrideVal = state.live.waitOverrides?.[attr.id];
  const isLiveOverride = Boolean(
    state.live.active &&
      isNearTerm &&
      typeof overrideVal === 'number' &&
      Number.isFinite(overrideVal) &&
      overrideVal >= 0
  );

  const standbyWait = isLiveOverride ? Math.round(overrideVal) : calibratedExpected;
  const isSingleRiderApplied = isSingleRiderEnabledFor(state, attr);
  const effectiveWait = isSingleRiderApplied
    ? Math.max(5, Math.round(standbyWait * 0.4))
    : standbyWait;

  const waitDiff = baselineExpected - standbyWait;

  return {
    baseWait,
    expectedWait: calibratedExpected,
    baselineExpected,
    standbyWait,
    effectiveWait,
    isLiveOverride,
    isSingleRiderApplied,
    isNightShowDip: nightShowMult < 1.0,
    waitDiff,
  };
}

/**
 * 時間帯推移を分析し、朝イチ急増メリット・昼ピーク回避メリットを算出する
 */
function analyzeTemporalCurve(attr, arrivalMin, lineCutMin, endMin, state, calibration, currentWait) {
  const maxCheckMin = Math.min(endMin - attr.duration_min, lineCutMin - 20);
  const startFuture = Math.ceil((arrivalMin + 60) / 60) * 60;

  let minFutureWait = null;
  let maxFutureWait = null;

  for (let m = startFuture; m <= maxCheckMin; m += 60) {
    const fw = getWaitInfo(attr, m, state, false, calibration).effectiveWait;
    if (minFutureWait === null || fw < minFutureWait) minFutureWait = fw;
    if (maxFutureWait === null || fw > maxFutureWait) maxFutureWait = fw;
  }

  const morningSurge =
    arrivalMin < 595 && maxFutureWait !== null ? Math.max(0, maxFutureWait - currentWait) : 0;
  const minsToLineCut = lineCutMin - arrivalMin;
  const avoidableWait =
    minFutureWait !== null && minsToLineCut > 150 ? Math.max(0, currentWait - minFutureWait) : 0;

  return { morningSurge, avoidableWait };
}

/**
 * エリア間の徒歩移動コストを算出する（全区間徒歩移動）
 * @param {string} fromArea
 * @param {string} toArea
 * @param {object} distancesData
 */
export function calcTravel(fromArea, toArea, distancesData) {
  const walkMatrix = distancesData.walk_matrix_min || {};
  const sameAreaMin = distancesData.meta?.same_area_walk_min ?? 2;

  const walkMin =
    fromArea === toArea
      ? fromArea === 'entrance'
        ? 0
        : sameAreaMin
      : walkMatrix[fromArea]?.[toArea] ?? 10;

  return {
    mode: 'walk',
    fromArea,
    toArea,
    walkMin,
    waitMin: 0,
    rideMin: 0,
    totalMin: walkMin,
    fatigueCost: walkMin * 1.5,
    distanceM: null,
    routePoints: null,
    viaAreas: [fromArea, toArea],
    isPrecise: false,
    transit: null,
    walkSavedMin: 0,
  };
}

/**
 * 地図上の実座標・歩道ネットワークを用いた精密徒歩ルート計算（座標不明時はエリア距離表へフォールバック）
 */
export function calcPreciseTravel({
  fromPos = null,
  fromAttrId = null,
  fromRestId = null,
  fromArea = 'entrance',
  toAttrId = null,
  toRestId = null,
  toArea = 'entrance',
  distancesData,
}) {
  const fromSpec =
    fromPos && typeof fromPos.lat === 'number' && typeof fromPos.lng === 'number'
      ? { lat: fromPos.lat, lng: fromPos.lng }
      : fromAttrId
        ? { attractionId: fromAttrId }
        : fromRestId
          ? { restaurantId: fromRestId }
          : { areaId: fromArea };

  const toSpec = toAttrId
    ? { attractionId: toAttrId }
    : toRestId
      ? { restaurantId: toRestId }
      : { areaId: toArea };
  const route = findShortestRoute(fromSpec, toSpec);

  if (route) {
    return {
      mode: 'walk',
      fromArea,
      toArea,
      walkMin: route.walkMin,
      waitMin: 0,
      rideMin: 0,
      totalMin: route.walkMin,
      fatigueCost: route.walkMin * 1.5,
      distanceM: route.distanceM,
      routePoints: route.points,
      viaAreas: route.viaAreas,
      isPrecise: true,
      transit: null,
      walkSavedMin: 0,
    };
  }

  return calcTravel(fromArea, toArea, distancesData);
}

/**
 * 2026年最新ルールに基づくDPAクールダウン・予算・枚数状況を算出する
 * @param {object} state
 * @param {number} currentMin
 * @param {Map<string, object>} attractionsById
 */
export function computeDpaStatus(state, currentMin, attractionsById) {
  const activeDpas = state.live.active && Array.isArray(state.live.dpas) ? state.live.dpas : [];
  let spentYen = 0;
  let latestDpa = null;
  let latestPurchasedMin = -1;

  for (const d of activeDpas) {
    const attr = attractionsById.get(d.attractionId);
    const price = typeof d.price === 'number' && d.price > 0 ? d.price : attr?.dpa_price ?? 0;
    spentYen += price;

    const purchasedMin = timeToMin(d.purchasedAt, currentMin);
    if (purchasedMin >= latestPurchasedMin) {
      latestPurchasedMin = purchasedMin;
      latestDpa = d;
    }
  }

  const purchasedCount = activeDpas.length;
  const remainingBudget = Math.max(0, (state.settings.dpaBudgetYen ?? 0) - spentYen);
  const remainingCount = Math.max(0, (state.settings.dpaMaxCount ?? 0) - purchasedCount);

  let nextAvailableMin = currentMin;
  let cooldownRuleText = '購入可能（未取得）';

  if (latestDpa) {
    const purchasedMin = timeToMin(latestDpa.purchasedAt, currentMin);
    const startMin = timeToMin(latestDpa.startTime, currentMin + 60);
    const plus60 = purchasedMin + 60;
    const cooldownMin = Math.min(plus60, startMin);
    nextAvailableMin = Math.max(currentMin, cooldownMin);

    if (cooldownMin <= currentMin) {
      cooldownRuleText = `クールダウン解除済み（${minToTime(cooldownMin)}〜）`;
    } else if (startMin < plus60) {
      cooldownRuleText = `利用開始時刻（${minToTime(startMin)}）に購入可能`;
    } else {
      cooldownRuleText = `購入60分後（${minToTime(plus60)}）に購入可能`;
    }
  }

  const canBuyNow =
    nextAvailableMin <= currentMin && remainingCount > 0 && remainingBudget >= MIN_DPA_PRICE;

  return {
    spentYen,
    remainingBudget,
    purchasedCount,
    remainingCount,
    nextAvailableMin,
    canBuyNow,
    latestDpa,
    cooldownRuleText,
  };
}

/**
 * 候補アトラクションのスコアと推奨理由を算出する
 */
function scoreCandidate({
  attr,
  priority,
  travel,
  waitInfo,
  temporal,
  curArea,
  otherRemainingInArea,
  arrivalMin,
  lineCutMin,
  areaNames,
  weather,
}) {
  const P = priority === 'must' ? 100 : 45;
  const C_wait = waitInfo.effectiveWait * 0.6;
  const C_travel = travel.fatigueCost * 1.4;
  const B_cluster = (attr.area === curArea ? 12 : 0) + (otherRemainingInArea > 0 ? 5 : 0);

  let B_bargain = 0;
  if (waitInfo.isLiveOverride) {
    if (waitInfo.waitDiff >= 10) {
      B_bargain = Math.min(40, waitInfo.waitDiff * 0.8);
    } else if (waitInfo.waitDiff <= -15) {
      B_bargain = -Math.min(20, Math.abs(waitInfo.waitDiff) * 0.3);
    }
  }

  const minsToLineCut = lineCutMin - arrivalMin;
  let B_urgency = 0;
  if (priority === 'must' && minsToLineCut <= 120) {
    B_urgency = Math.min(35, Math.max(0, 120 - minsToLineCut) * 0.3);
  }

  const B_sr = waitInfo.isSingleRiderApplied ? 8 : 0;
  const isRainIndoor = weather === 'rain' && getAttractionStats(attr.id).indoor;
  const B_weather = isRainIndoor ? 6 : 0;
  const B_morning =
    temporal.morningSurge >= 20 ? Math.min(24, temporal.morningSurge * 0.55) : 0;
  const C_peak =
    temporal.avoidableWait >= 25 ? Math.min(38, temporal.avoidableWait * 0.65) : 0;

  const score =
    P - C_wait - C_travel + B_cluster + B_bargain + B_urgency + B_sr + B_weather + B_morning - C_peak;

  const reasons = [];
  const distSuffix = travel.distanceM >= 40 ? `・約${travel.distanceM}m` : '';
  if (attr.area === curArea && !travel.isPrecise) {
    reasons.push(
      curArea === 'entrance'
        ? 'エントランスからすぐ'
        : `同じエリア（徒歩${travel.walkMin}分）`
    );
  } else if (travel.walkMin === 0) {
    reasons.push('現在地のすぐ近く');
  } else {
    reasons.push(`現在地から徒歩${travel.walkMin}分${distSuffix}`);
  }

  if (waitInfo.isLiveOverride && waitInfo.waitDiff >= 10) {
    reasons.push(`通常より${waitInfo.waitDiff}分空いている（狙い目）`);
  } else if (waitInfo.isLiveOverride && waitInfo.waitDiff <= -15) {
    reasons.push(`通常より${Math.abs(waitInfo.waitDiff)}分混雑中`);
  }

  if (B_morning >= 12) {
    reasons.push(`朝イチ狙い目（昼は+${Math.round(temporal.morningSurge)}分混雑）`);
  } else if (waitInfo.isNightShowDip) {
    reasons.push('夜ショー裏で空きやすい');
  }

  if (priority === 'must') {
    if (minsToLineCut <= 90) {
      reasons.push(`必須・受付終了まで残り${Math.max(0, Math.round(minsToLineCut))}分`);
    } else {
      reasons.push('必須アトラクション');
    }
  } else if (waitInfo.effectiveWait <= 20) {
    reasons.push(`待ち時間${waitInfo.effectiveWait}分で効率的`);
  }

  if (waitInfo.isSingleRiderApplied) {
    reasons.push('シングルライダー短縮適用');
  }

  if (isRainIndoor) {
    reasons.push('雨天でも快適な屋内施設');
  }

  if (otherRemainingInArea > 0 && attr.area !== curArea) {
    const areaLabel = areaNames?.[attr.area] ?? attr.area;
    reasons.push(`${areaLabel}に他の候補${otherRemainingInArea}件あり`);
  }

  return {
    score,
    reasons: reasons.slice(0, 3),
  };
}

/**
 * 指定された時刻・エリアから実行可能なスタンバイ候補リストを取得する
 */
function findEligibleStandbyCandidates({
  attractions,
  state,
  distancesData,
  visited,
  reservedDpaAttrIds,
  t,
  startMin,
  curArea,
  curPos = null,
  curAttrId = null,
  curRestId = null,
  parkCloseMin,
  endMin,
  nextAnchor,
  calibration,
  enableLookahead = false,
}) {
  const isNearTerm = t - startMin <= NEAR_TERM_WINDOW_MIN;
  const remainingByArea = new Map();

  for (const attr of attractions) {
    if (visited.has(attr.id)) continue;
    const priority = state.settings.priorities[attr.id] ?? 'want';
    if (priority === 'skip') continue;
    const status = state.live.active ? state.live.statusOverrides[attr.id] ?? 'open' : 'open';
    if (status !== 'open') continue;
    remainingByArea.set(attr.area, (remainingByArea.get(attr.area) ?? 0) + 1);
  }

  const candidates = [];

  for (const attr of attractions) {
    if (visited.has(attr.id)) continue;
    if (reservedDpaAttrIds.has(attr.id)) continue;

    const priority = state.settings.priorities[attr.id] ?? 'want';
    if (priority === 'skip') continue;

    const status = state.live.active ? state.live.statusOverrides[attr.id] ?? 'open' : 'open';
    if (status !== 'open') continue;

    const lineCutMin = parkCloseMin - (attr.line_cut_before_close_min ?? 30);
    const travel = calcPreciseTravel({
      fromPos: curPos,
      fromAttrId: curAttrId,
      fromRestId: curRestId,
      fromArea: curArea,
      toAttrId: attr.id,
      toArea: attr.area,
      distancesData,
    });
    const arrivalMin = t + travel.totalMin;

    if (arrivalMin > lineCutMin) continue;

    const waitInfo = getWaitInfo(attr, arrivalMin, state, isNearTerm, calibration);
    const finishMin = arrivalMin + waitInfo.effectiveWait + attr.duration_min;

    if (finishMin > endMin) continue;

    if (nextAnchor) {
      const travelAfter = calcPreciseTravel({
        fromAttrId: attr.id,
        fromArea: attr.area,
        toAttrId: nextAnchor.attraction?.id || null,
        toRestId: nextAnchor.restaurant?.id || null,
        toArea: nextAnchor.area,
        distancesData,
      });
      if (finishMin + travelAfter.totalMin > nextAnchor.startMin) {
        continue;
      }
    }

    const totalInArea = remainingByArea.get(attr.area) ?? 0;
    const otherRemainingInArea = Math.max(0, totalInArea - 1);
    const temporal = analyzeTemporalCurve(
      attr,
      arrivalMin,
      lineCutMin,
      endMin,
      state,
      calibration,
      waitInfo.effectiveWait
    );

    const { score, reasons } = scoreCandidate({
      attr,
      priority,
      travel,
      waitInfo,
      temporal,
      curArea,
      otherRemainingInArea,
      arrivalMin,
      lineCutMin,
      areaNames: distancesData.area_names,
      weather: state.settings.weather || 'sunny',
    });

    candidates.push({
      attr,
      priority,
      travel,
      arrivalMin,
      finishMin,
      waitInfo,
      lineCutMin,
      score,
      lookaheadScore: score,
      reasons,
    });
  }

  candidates.sort((a, b) => b.score - a.score);

  // 上位4候補について1手先の連続効率を評価（近視眼的な待ち時間増を回避）
  if (enableLookahead && candidates.length >= 2) {
    const beam = candidates.slice(0, 4);
    for (const c1 of beam) {
      const nextVisited = new Set(visited);
      nextVisited.add(c1.attr.id);
      const nextList = findEligibleStandbyCandidates({
        attractions,
        state,
        distancesData,
        visited: nextVisited,
        reservedDpaAttrIds,
        t: c1.finishMin,
        startMin,
        curArea: c1.attr.area,
        curPos: null,
        curAttrId: c1.attr.id,
        parkCloseMin,
        endMin,
        nextAnchor,
        calibration,
        enableLookahead: false,
      });
      const c2 = nextList[0];
      if (c2) {
        c1.lookaheadScore =
          c1.score -
          (c1.waitInfo.effectiveWait + c2.waitInfo.effectiveWait) * 0.12 -
          (c1.travel.walkMin + c2.travel.walkMin) * 0.35 +
          (c2.priority === 'must' ? 10 : 0);
      }
    }
    const rest = candidates.slice(4);
    beam.sort((a, b) => b.lookaheadScore - a.lookaheadScore);
    return [...beam, ...rest];
  }

  return candidates;
}

/**
 * 新規DPA購入提案の空きスロットを探索する
 */
function findProposedDpaSlot({
  attr,
  earliestStart,
  endMin,
  anchors,
  consumedAnchorIds,
}) {
  const stepMin = 15;
  const rideSpan = DPA_WAIT_MIN + attr.duration_min;
  const activeAnchors = anchors
    .filter((a) => !consumedAnchorIds.has(a.uid))
    .sort((a, b) => a.startMin - b.startMin);

  for (let cand = earliestStart; cand + rideSpan <= endMin; cand += stepMin) {
    const candFinish = cand + rideSpan;
    const collides = activeAnchors.some((a) => {
      const aEnd = a.type === 'fixed_event' ? a.endMin : a.startMin + DPA_WAIT_MIN + (a.attraction?.duration_min ?? 5);
      return !(candFinish + 10 <= a.startMin || cand >= aEnd + 10);
    });
    if (!collides) {
      return {
        startMin: cand,
        endMin: Math.min(endMin, cand + 60),
      };
    }
  }
  return null;
}

/**
 * 待ち時間削減コーチ：設定の小さな変更（SR・DPA枠・朝ゴールデンタイム）による短縮効果を反実仮想計算する
 */
function computeWaitSavingTips(state, mainResult, attractionsData, distancesData) {
  const tips = [];
  const attractions = attractionsData.attractions || [];

  // 1. シングルライダー有効化による短縮余地
  const srIds = Array.isArray(state.settings.singleRiderIds) ? state.settings.singleRiderIds : [];
  const allSrIds = attractions.filter((a) => a.single_rider).map((a) => a.id);
  const hasUnusedSr = !state.settings.useSingleRider || srIds.length < allSrIds.length;
  if (hasUnusedSr) {
    const altState = {
      ...state,
      settings: {
        ...state.settings,
        useSingleRider: true,
        singleRiderIds: allSrIds,
      },
    };
    const altRes = optimize(altState, attractionsData, distancesData, { skipTips: true });
    const saved = mainResult.summary.totalWaitMin - altRes.summary.totalWaitMin;
    if (saved >= 20 && altRes.summary.plannedRidesCount >= mainResult.summary.plannedRidesCount) {
      tips.push({
        id: 'enable_sr',
        actionType: 'enable_sr',
        title: `シングルライダー有効化で待ち時間 約${saved}分短縮`,
        description: '対象施設でシングルライダーを使うと、DPA予算を使わずに大幅な時短が可能です。',
        actionLabel: 'すべて有効にする',
      });
    }
  }

  // 2. DPAあと1枚追加した場合のROI
  if ((state.settings.dpaMaxCount ?? 0) < 6) {
    const altState = {
      ...state,
      settings: {
        ...state.settings,
        dpaMaxCount: (state.settings.dpaMaxCount ?? 0) + 1,
        dpaBudgetYen: (state.settings.dpaBudgetYen ?? 0) + 2500,
      },
    };
    const altRes = optimize(altState, attractionsData, distancesData, { skipTips: true });
    const saved = mainResult.summary.totalWaitMin - altRes.summary.totalWaitMin;
    const addedCost = altRes.summary.totalDpaCost - mainResult.summary.totalDpaCost;
    if (saved >= 45 && addedCost > 0) {
      tips.push({
        id: 'expand_dpa_one',
        actionType: 'expand_dpa_one',
        addedBudget: 2500,
        title: `DPAを+1枚（+¥${addedCost.toLocaleString('ja-JP')}）で待ち時間 約${saved}分短縮`,
        description: '100分超えの行列を1つスキップでき、他施設の体験数や余裕も増えます。',
        actionLabel: 'DPA上限を+1枚にする',
      });
    }
  }

  // 3. 朝ゴールデンタイム（09:00〜10:15）に食事・休憩が入っていないかチェック
  const morningFixed = (state.fixedEvents || []).find((ev) => {
    if (ev.category !== 'restaurant' && ev.category !== 'break') return false;
    const s = timeToMin(ev.startTime);
    const e = timeToMin(ev.endTime);
    return !(e <= 540 || s >= 615);
  });
  if (morningFixed) {
    tips.push({
      id: 'morning_event_warning',
      actionType: 'info',
      title: `朝のゴールデンタイム（09:00〜10:15）に「${morningFixed.title}」が入っています`,
      description: '開園直後は最も待ち時間が短い時間帯です。食事や休憩は11:00〜14:30の混雑ピークへずらすと効率的です。',
      actionLabel: '',
    });
  }

  // 4. 食事予定のモバイルオーダー切替による待ち時間短縮
  for (const ev of state.fixedEvents || []) {
    if (ev.category !== 'restaurant' || !ev.restaurantId) continue;
    if ((ev.orderMode || 'standby') === 'mobile_order') continue;
    const rest = getRestaurantById(ev.restaurantId);
    if (!rest || !rest.mobileOrder) continue;
    const evStart = timeToMin(ev.startTime);
    const standbyInfo = getRestaurantWaitInfo(rest, evStart, state, {
      orderMode: 'standby',
      isNearTerm: false,
      calibration: mainResult.calibration,
    });
    const moInfo = getRestaurantWaitInfo(rest, evStart, state, {
      orderMode: 'mobile_order',
      isNearTerm: false,
      calibration: mainResult.calibration,
    });
    const saved = standbyInfo.effectiveWait - moInfo.effectiveWait;
    if (saved >= 15) {
      tips.push({
        id: `switch_meal_mo_${ev.id}`,
        actionType: 'switch_meal_mo',
        eventId: ev.id,
        title: `「${rest.name}」をモバイルオーダー利用で食事待ち 約${saved}分短縮`,
        description: `店頭並び（約${standbyInfo.effectiveWait}分）を事前注文に切り替えると受取約${moInfo.effectiveWait}分で済みます。`,
        actionLabel: 'モバイルオーダーに切替',
      });
      break;
    }
  }

  return tips;
}

/**
 * 全体の最適化（Top3・残り時間タイムライン・サマリー）を実行する
 * @param {object} state
 * @param {object} attractionsData
 * @param {object} distancesData
 * @param {object} [options]
 */
export function optimize(state, attractionsData, distancesData, options = {}) {
  const skipTips = Boolean(options.skipTips);
  const attractions = attractionsData.attractions || [];
  const attractionsById = new Map(attractions.map((a) => [a.id, a]));
  const areaNames = distancesData.area_names || {};

  const effectivePlanMode = options.overridePlanMode || state.settings.planMode;
  const rawPlanned = Array.isArray(state.settings.plannedOrder)
    ? state.settings.plannedOrder.filter(
        (tok) => attractionsById.has(tok) || (isRestPlanToken(tok) && RESTAURANTS_BY_ID.has(extractRestId(tok)))
      )
    : [];
  const isPlannedMode = effectivePlanMode === 'planned' && rawPlanned.length > 0;
  const plannedIndexMap = new Map(rawPlanned.map((id, idx) => [id, idx]));

  const isLive = Boolean(state.live.active);
  const entryMin = timeToMin(state.settings.entryTime, 540);
  const leaveMin = timeToMin(state.settings.leaveTime, 1260);
  const parkCloseMin = timeToMin(state.settings.parkCloseTime, 1260);

  const rawStartMin = isLive ? timeToMin(state.live.currentTime, entryMin) : entryMin;
  const startMin = Math.max(0, rawStartMin);
  const startPos = isLive && state.live.currentPos ? state.live.currentPos : null;
  const startArea = startPos ? state.live.currentArea || 'entrance' : isLive ? state.live.currentArea || 'entrance' : 'entrance';
  const endMin = Math.min(leaveMin, parkCloseMin);

  const visitedInitial = new Set(isLive ? state.live.completedIds || [] : []);
  const dpaStatus = computeDpaStatus(state, startMin, attractionsById);
  const calibration = computeLiveCrowdCalibration(state, attractions, startMin);
  const effectiveCrowdFactor =
    (state.settings.crowdMultiplier ?? 1.0) * (calibration.active ? calibration.factor : 1.0);

  // アンカー予定（固定予定 + 取得済みDPA）を構築
  const anchors = [];
  for (const ev of state.fixedEvents || []) {
    const evStart = timeToMin(ev.startTime);
    const evEnd = timeToMin(ev.endTime);
    if (evEnd <= startMin || evStart >= endMin) continue;
    const rest = ev.restaurantId ? getRestaurantById(ev.restaurantId) : null;
    anchors.push({
      uid: `fixed_${ev.id}`,
      type: 'fixed_event',
      title: ev.title,
      category: ev.category,
      area: rest?.area || ev.area,
      restaurant: rest,
      orderMode: ev.orderMode || 'standby',
      startMin: Math.max(startMin, evStart),
      endMin: Math.min(endMin, evEnd),
      rawEvent: ev,
    });
  }

  const reservedDpaAttrIds = new Set();
  if (isLive) {
    for (const dpa of state.live.dpas || []) {
      const attr = attractionsById.get(dpa.attractionId);
      if (!attr) continue;
      if (dpa.used || visitedInitial.has(attr.id)) continue;
      const dStart = timeToMin(dpa.startTime);
      const dEnd = timeToMin(dpa.endTime);
      if (dEnd <= startMin || dStart >= endMin) continue;

      const status = state.live.statusOverrides?.[attr.id] ?? 'open';
      if (status === 'closed') continue;

      reservedDpaAttrIds.add(attr.id);
      anchors.push({
        uid: `dpa_${dpa.id}`,
        type: 'acquired_dpa',
        title: attr.name,
        area: attr.area,
        startMin: Math.max(startMin, dStart),
        endMin: Math.min(endMin, dEnd),
        attraction: attr,
        dpaRecord: dpa,
      });
    }
  }

  anchors.sort((a, b) => a.startMin - b.startMin);

  // 緊急DPAアラート判定（取得済みDPAが利用時間帯内、または移動+25分以内に開始）
  let urgentDpa = null;
  for (const anc of anchors) {
    if (anc.type !== 'acquired_dpa') continue;
    const travel = calcPreciseTravel({
      fromPos: startPos,
      fromArea: startArea,
      toAttrId: anc.attraction?.id || null,
      toArea: anc.area,
      distancesData,
    });
    if (startMin >= anc.startMin - travel.totalMin - 25 && startMin <= anc.endMin) {
      urgentDpa = {
        attraction: anc.attraction,
        dpaRecord: anc.dpaRecord,
        travel,
        startMin: anc.startMin,
        endMin: anc.endMin,
        isActiveNow: startMin >= anc.startMin,
      };
      break;
    }
  }

  // PRO-TIP（通常より大幅に空いている狙い目アトラクション）の抽出
  let proTip = null;
  if (isLive) {
    let bestBargain = null;
    for (const attr of attractions) {
      if (visitedInitial.has(attr.id)) continue;
      const p = state.settings.priorities[attr.id] ?? 'want';
      if (p === 'skip') continue;
      const st = state.live.statusOverrides?.[attr.id] ?? 'open';
      if (st !== 'open') continue;
      const wi = getWaitInfo(attr, startMin, state, true, calibration);
      if (wi.isLiveOverride && wi.waitDiff >= 15) {
        if (!bestBargain || wi.waitDiff > bestBargain.waitDiff) {
          bestBargain = {
            attraction: attr,
            actualWait: wi.standbyWait,
            expectedWait: wi.baselineExpected,
            waitDiff: wi.waitDiff,
          };
        }
      }
    }
    proTip = bestBargain;
  }

  // DPA完売予測アラート・再販ヒントの生成
  const dpaAlerts = [];
  for (const attr of attractions) {
    if (!attr.dpa_available) continue;
    if (visitedInitial.has(attr.id) || reservedDpaAttrIds.has(attr.id)) continue;
    const p = state.settings.priorities[attr.id] ?? 'want';
    if (p === 'skip') continue;
    const st = isLive ? state.live.statusOverrides?.[attr.id] ?? 'open' : 'open';
    if (st === 'closed') continue;

    const stats = getAttractionStats(attr.id);
    const predictedSelloutMin = predictDpaSelloutMin(attr.id, effectiveCrowdFactor);
    if (predictedSelloutMin === null) continue;

    const isMarkedSoldOut = isLive && state.live.dpaStatusOverrides?.[attr.id] === 'sold_out';
    const isMarkedAvail = isLive && state.live.dpaStatusOverrides?.[attr.id] === 'available';
    const isSoldOut = isMarkedSoldOut || (!isMarkedAvail && startMin > predictedSelloutMin);
    const minsLeft = Math.max(0, predictedSelloutMin - startMin);

    if (isSoldOut) {
      if (stats.dpaResaleNote && (p === 'must' || attr.id === 'frozen_journey')) {
        dpaAlerts.push({
          attraction: attr,
          priority: p,
          status: 'sold_out',
          avgSellout: stats.dpaAvgSellout,
          predictedSelloutMin,
          minsLeft: 0,
          resaleNote: stats.dpaResaleNote,
        });
      }
    } else if (minsLeft <= 150 && (p === 'must' || minsLeft <= 90)) {
      dpaAlerts.push({
        attraction: attr,
        priority: p,
        status: 'selling',
        avgSellout: stats.dpaAvgSellout,
        predictedSelloutMin,
        minsLeft,
        resaleNote: stats.dpaResaleNote || '',
      });
    }
  }
  dpaAlerts.sort((a, b) => {
    if (a.status !== b.status) return a.status === 'selling' ? -1 : 1;
    return a.minsLeft - b.minsLeft;
  });

  // 残り時間タイムライン生成シミュレーション
  const timeline = [];
  const visited = new Set(visitedInitial);
  const consumedAnchorIds = new Set();

  let t = startMin;
  let curArea = startArea;
  let curPos = startPos;
  let curAttrId = null;
  let curRestId = null;
  let simSpent = dpaStatus.spentYen;
  let simCount = dpaStatus.purchasedCount;
  let simNextDpaAvail = dpaStatus.nextAvailableMin;
  let proposedDpaCount = 0;
  let proposedDpaCost = 0;

  let immediateDpaProposal = null;
  const soonProposedDpaAttrIds = new Set();

  let steps = 0;
  while (t < endMin && steps < MAX_SIMULATION_STEPS) {
    steps += 1;

    // 予算・枚数・クールダウン条件を満たす場合、待ち時間大幅短縮できる施設にDPA購入を提案
    if (
      t >= simNextDpaAvail &&
      simCount < (state.settings.dpaMaxCount ?? 0) &&
      (state.settings.dpaBudgetYen ?? 0) - simSpent >= MIN_DPA_PRICE
    ) {
      const remBudget = (state.settings.dpaBudgetYen ?? 0) - simSpent;
      const scoredDpaTargets = attractions
        .map((attr) => {
          if (visited.has(attr.id) || reservedDpaAttrIds.has(attr.id)) return null;
          if (!attr.dpa_available || attr.dpa_price > remBudget) return null;
          const p = state.settings.priorities[attr.id] ?? 'want';
          if (p === 'skip') return null;
          const st = isLive ? state.live.statusOverrides?.[attr.id] ?? 'open' : 'open';
          if (st !== 'open') return null;
          if (isLive && state.live.dpaStatusOverrides?.[attr.id] === 'sold_out') return null;
          const predictedSellout = predictDpaSelloutMin(attr.id, effectiveCrowdFactor);
          const isExplicitlyAvail = isLive && state.live.dpaStatusOverrides?.[attr.id] === 'available';
          if (!isExplicitlyAvail && predictedSellout !== null && t > predictedSellout) return null;

          const wi = getWaitInfo(attr, t + 30, state, t === startMin, calibration);
          const timeSaved = wi.effectiveWait - DPA_WAIT_MIN;
          if (timeSaved < 45) return null;

          const minsUntilSellout = predictedSellout !== null ? Math.max(0, predictedSellout - t) : 999;
          const selloutBonus = minsUntilSellout <= 75 ? 180 : minsUntilSellout <= 150 ? 70 : 0;
          const planBoost = isPlannedMode && plannedIndexMap.has(attr.id) ? 150 : 0;
          const roiScore = (p === 'must' ? 1000 : 0) + planBoost + timeSaved * 2.2 + selloutBonus;
          return { attr, timeSaved, predictedSellout, roiScore };
        })
        .filter(Boolean)
        .sort((a, b) => b.roiScore - a.roiScore);

      if (scoredDpaTargets.length > 0) {
        const { attr: chosen, predictedSellout } = scoredDpaTargets[0];
        const earliestOffset = predictedSellout !== null && predictedSellout >= 810 ? 20 : 30;
        const slot = findProposedDpaSlot({
          attr: chosen,
          earliestStart: t + earliestOffset,
          endMin,
          anchors,
          consumedAnchorIds,
        });
        if (slot) {
          const expectedSaved = Math.max(
            0,
            getWaitInfo(chosen, slot.startMin, state, false, calibration).effectiveWait - DPA_WAIT_MIN
          );
          reservedDpaAttrIds.add(chosen.id);
          if (t <= startMin + 45) {
            soonProposedDpaAttrIds.add(chosen.id);
          }
          if (!immediateDpaProposal && t === startMin) {
            immediateDpaProposal = {
              attraction: chosen,
              price: chosen.dpa_price,
              savedMin: expectedSaved,
              purchasedAtMin: t,
              windowStartMin: slot.startMin,
              windowEndMin: slot.endMin,
              predictedSelloutMin: predictedSellout,
            };
          }
          anchors.push({
            uid: `proposed_dpa_${chosen.id}_${t}`,
            type: 'proposed_dpa',
            title: chosen.name,
            area: chosen.area,
            startMin: slot.startMin,
            endMin: slot.endMin,
            purchasedAtMin: t,
            price: chosen.dpa_price,
            savedMin: expectedSaved,
            attraction: chosen,
          });
          anchors.sort((a, b) => a.startMin - b.startMin);

          simSpent += chosen.dpa_price;
          simCount += 1;
          proposedDpaCount += 1;
          proposedDpaCost += chosen.dpa_price;
          simNextDpaAvail = Math.min(t + 60, slot.startMin);
        }
      }
    }

    const nextAnchor = anchors.find((a) => !consumedAnchorIds.has(a.uid)) || null;

    const cands = findEligibleStandbyCandidates({
      attractions,
      state,
      distancesData,
      visited,
      reservedDpaAttrIds,
      t,
      startMin,
      curArea,
      curPos,
      curAttrId,
      curRestId,
      parkCloseMin,
      endMin,
      nextAnchor,
      calibration,
      enableLookahead: true,
    });

    let chosenPlannedStop = null;
    let firstPendingToken = null;
    if (isPlannedMode) {
      for (const pid of rawPlanned) {
        if (isRestPlanToken(pid)) {
          if (visited.has(pid)) continue;
          const restId = extractRestId(pid);
          const rest = getRestaurantById(restId);
          const rSt = rest && isLive ? state.live.restaurantStatusOverrides?.[restId] ?? 'open' : 'open';
          if (!rest || rSt === 'closed') continue;
          if (!firstPendingToken) firstPendingToken = pid;

          const travel = calcPreciseTravel({
            fromPos: curPos,
            fromAttrId: curAttrId,
            fromRestId: curRestId,
            fromArea: curArea,
            toRestId: rest.id,
            toArea: rest.area,
            distancesData,
          });
          const arrivalMin = t + travel.totalMin;
          if (arrivalMin >= endMin) continue;

          const orderMode = state.settings.plannedRestModes?.[rest.id] || getDefaultRestOrderMode(rest);
          const waitInfo = getRestaurantWaitInfo(rest, arrivalMin, state, {
            orderMode,
            isNearTerm: arrivalMin - startMin <= NEAR_TERM_WINDOW_MIN,
            calibration,
          });
          const finishMin = Math.min(endMin, arrivalMin + waitInfo.effectiveWait + (rest.mealDurationMin || 35));
          if (nextAnchor) {
            const travelAfter = calcPreciseTravel({
              fromRestId: rest.id,
              fromArea: rest.area,
              toAttrId: nextAnchor.attraction?.id || null,
              toRestId: nextAnchor.restaurant?.id || null,
              toArea: nextAnchor.area,
              distancesData,
            });
            if (finishMin + travelAfter.totalMin > nextAnchor.startMin) continue;
          }

          chosenPlannedStop = {
            kind: 'rest',
            pid,
            rest,
            orderMode,
            travel,
            arrivalMin,
            finishMin,
            waitInfo,
          };
          break;
        } else {
          if (visited.has(pid) || reservedDpaAttrIds.has(pid)) continue;
          const pAttr = attractionsById.get(pid);
          const pSt = pAttr && isLive ? state.live.statusOverrides?.[pid] ?? 'open' : 'open';
          if (pAttr && pSt === 'open' && !firstPendingToken) {
            firstPendingToken = pid;
          }
          const found = cands.find((c) => c.attr.id === pid);
          if (found) {
            chosenPlannedStop = { kind: 'attr', pid, cand: found };
            break;
          }
        }
      }
    }

    if (chosenPlannedStop?.kind === 'rest') {
      const s = chosenPlannedStop;
      if (s.travel.totalMin > 0 || (s.travel.distanceM ?? 0) >= 35) {
        timeline.push({
          kind: 'travel',
          startMin: t,
          endMin: s.arrivalMin,
          travel: s.travel,
          fromArea: curArea,
          toArea: s.rest.area,
          toRestId: s.rest.id,
          toLabel: s.rest.name,
        });
      }
      const reasonTag =
        s.pid === firstPendingToken ? '📋 事前計画の順番' : '📋 計画順（空き枠/休止回避）';
      timeline.push({
        kind: 'planned_dining',
        startMin: s.arrivalMin,
        endMin: s.finishMin,
        restaurant: s.rest,
        planToken: s.pid,
        planOrderIndex: plannedIndexMap.has(s.pid) ? plannedIndexMap.get(s.pid) + 1 : null,
        orderMode: s.orderMode,
        waitMin: s.waitInfo.effectiveWait,
        waitInfo: s.waitInfo,
        reasons: [reasonTag],
      });
      visited.add(s.pid);
      t = s.finishMin;
      curArea = s.rest.area;
      curPos = null;
      curAttrId = null;
      curRestId = s.rest.id;
      continue;
    }

    if (cands.length > 0) {
      let best = cands[0];
      let extraReason = '';
      if (isPlannedMode) {
        if (chosenPlannedStop?.kind === 'attr') {
          best = chosenPlannedStop.cand;
          extraReason =
            chosenPlannedStop.pid === firstPendingToken
              ? '📋 事前計画の順番'
              : '📋 計画順（空き枠/休止回避）';
        } else if (firstPendingToken) {
          extraReason = '⏱ 次の予定前の空き時間で体験';
        }
      }

      if (best.travel.totalMin > 0 || (best.travel.distanceM ?? 0) >= 35) {
        timeline.push({
          kind: 'travel',
          startMin: t,
          endMin: best.arrivalMin,
          travel: best.travel,
          fromArea: curArea,
          toArea: best.attr.area,
          toAttrId: best.attr.id,
          toLabel: best.attr.name,
        });
      }

      timeline.push({
        kind: 'standby',
        startMin: best.arrivalMin,
        endMin: best.finishMin,
        attraction: best.attr,
        priority: best.priority,
        waitMin: best.waitInfo.effectiveWait,
        waitInfo: best.waitInfo,
        planOrderIndex: plannedIndexMap.has(best.attr.id) ? plannedIndexMap.get(best.attr.id) + 1 : null,
        reasons: extraReason ? [extraReason, ...best.reasons.filter((r) => r !== extraReason)] : best.reasons,
      });

      visited.add(best.attr.id);
      t = best.finishMin;
      curArea = best.attr.area;
      curPos = null;
      curAttrId = best.attr.id;
      curRestId = null;
      continue;
    }

    if (nextAnchor) {
      const travelToAnchor = calcPreciseTravel({
        fromPos: curPos,
        fromAttrId: curAttrId,
        fromRestId: curRestId,
        fromArea: curArea,
        toAttrId: nextAnchor.attraction?.id || null,
        toRestId: nextAnchor.restaurant?.id || null,
        toArea: nextAnchor.area,
        distancesData,
      });

      const earliestArrival = t + travelToAnchor.totalMin;
      const freeGap = nextAnchor.startMin - earliestArrival;
      if (freeGap >= 5) {
        timeline.push({
          kind: 'free_time',
          startMin: t,
          endMin: nextAnchor.startMin - travelToAnchor.totalMin,
          area: curArea,
          durationMin: freeGap,
        });
        t = nextAnchor.startMin - travelToAnchor.totalMin;
      }

      if (travelToAnchor.totalMin > 0 || (travelToAnchor.distanceM ?? 0) >= 35) {
        timeline.push({
          kind: 'travel',
          startMin: t,
          endMin: t + travelToAnchor.totalMin,
          travel: travelToAnchor,
          fromArea: curArea,
          toArea: nextAnchor.area,
          toAttrId: nextAnchor.attraction?.id || null,
          toRestId: nextAnchor.restaurant?.id || null,
          toLabel: nextAnchor.title,
        });
        t += travelToAnchor.totalMin;
      }

      const itemStart = Math.max(t, nextAnchor.startMin);
      if (nextAnchor.type === 'fixed_event') {
        const rest = nextAnchor.restaurant;
        let restWaitInfo = null;
        let itemEnd = Math.min(endMin, Math.max(itemStart + 5, nextAnchor.endMin));
        if (rest) {
          restWaitInfo = getRestaurantWaitInfo(rest, itemStart, state, {
            orderMode: nextAnchor.orderMode || 'standby',
            isNearTerm: itemStart - startMin <= NEAR_TERM_WINDOW_MIN,
            calibration,
          });
          const neededEnd = itemStart + restWaitInfo.effectiveWait + rest.mealDurationMin;
          itemEnd = Math.min(endMin, Math.max(itemEnd, neededEnd));
        }
        timeline.push({
          kind: 'fixed_event',
          startMin: itemStart,
          endMin: itemEnd,
          event: nextAnchor.rawEvent,
          area: nextAnchor.area,
          restaurant: rest,
          orderMode: nextAnchor.orderMode || 'standby',
          waitMin: restWaitInfo ? restWaitInfo.effectiveWait : 0,
          waitInfo: restWaitInfo,
        });
        t = itemEnd;
        curArea = nextAnchor.area;
        curPos = null;
        curAttrId = null;
        curRestId = rest?.id || null;
      } else {
        const attr = nextAnchor.attraction;
        const itemEnd = Math.min(endMin, itemStart + DPA_WAIT_MIN + attr.duration_min);
        timeline.push({
          kind: nextAnchor.type, // 'acquired_dpa' | 'proposed_dpa'
          startMin: itemStart,
          endMin: itemEnd,
          attraction: attr,
          waitMin: DPA_WAIT_MIN,
          windowStartMin: nextAnchor.startMin,
          windowEndMin: nextAnchor.endMin,
          purchasedAtMin: nextAnchor.purchasedAtMin,
          price: nextAnchor.price ?? attr.dpa_price,
          savedMin: nextAnchor.savedMin ?? 0,
        });
        visited.add(attr.id);
        t = itemEnd;
        curArea = attr.area;
        curPos = null;
        curAttrId = attr.id;
        curRestId = null;
      }

      consumedAnchorIds.add(nextAnchor.uid);
      continue;
    }

    break;
  }

  // サマリー集計
  let totalTravelMin = 0;
  let totalWalkMin = 0;
  let transitCount = 0;
  let attractionWaitMin = 0;
  let restaurantWaitMin = 0;
  let plannedRidesCount = 0;

  for (const item of timeline) {
    if (item.kind === 'travel') {
      totalTravelMin += item.travel.totalMin;
      totalWalkMin += item.travel.walkMin;
      if (item.travel.mode === 'transit') transitCount += 1;
    } else if (item.kind === 'standby' || item.kind === 'acquired_dpa' || item.kind === 'proposed_dpa') {
      attractionWaitMin += item.waitMin;
      plannedRidesCount += 1;
    } else if ((item.kind === 'fixed_event' || item.kind === 'planned_dining') && item.restaurant) {
      restaurantWaitMin += item.waitMin || 0;
    }
  }
  const totalWaitMin = attractionWaitMin + restaurantWaitMin;

  // 現在地から早く食べられる近いレストラン Top 3
  const nearbyRestaurants = RESTAURANTS
    .filter((r) => {
      const st = isLive ? state.live.restaurantStatusOverrides?.[r.id] ?? 'open' : 'open';
      return st !== 'closed';
    })
    .map((r) => {
      const tr = calcPreciseTravel({
        fromPos: startPos,
        fromArea: startArea,
        toRestId: r.id,
        toArea: r.area,
        distancesData,
      });
      const arrivalMin = startMin + tr.walkMin;
      const standbyInfo = getRestaurantWaitInfo(r, arrivalMin, state, {
        orderMode: 'standby',
        isNearTerm: true,
        calibration,
      });
      const bestMode = r.mobileOrder ? 'mobile_order' : r.prioritySeating ? 'priority_seating' : 'standby';
      const bestInfo = getRestaurantWaitInfo(r, arrivalMin, state, {
        orderMode: bestMode,
        isNearTerm: true,
        calibration,
      });
      return {
        restaurant: r,
        travel: tr,
        standbyWait: standbyInfo.effectiveWait,
        bestWait: bestInfo.effectiveWait,
        bestMode,
        totalMin: tr.walkMin + bestInfo.effectiveWait,
      };
    })
    .sort((a, b) => a.totalMin - b.totalMin)
    .slice(0, 3);

  const mustAttrs = attractions.filter((a) => (state.settings.priorities[a.id] ?? 'want') === 'must');
  const wantAttrs = attractions.filter((a) => (state.settings.priorities[a.id] ?? 'want') === 'want');
  const selectedCount = mustAttrs.length + wantAttrs.length;

  const mustCompleted = mustAttrs.filter((a) => visitedInitial.has(a.id)).length;
  const mustAchievable = mustAttrs.filter((a) => visited.has(a.id)).length;
  const missedMusts = mustAttrs
    .filter((a) => !visited.has(a.id))
    .map((attr) => {
      const st = isLive ? state.live.statusOverrides?.[attr.id] ?? 'open' : 'open';
      let reason = '時間枠に収まりませんでした';
      if (st === 'suspended') reason = 'システム調整（一時休止）中';
      else if (st === 'closed') reason = '案内終了';
      else if (startMin > parkCloseMin - (attr.line_cut_before_close_min ?? 30)) {
        reason = 'ラインカット時刻を過ぎています';
      }
      return { attraction: attr, reason };
    });

  // タイムライン上の直近DPA提案と整合したTop 3スタンバイ候補を算出
  const firstAnchor =
    anchors.find((a) => a.type === 'fixed_event' || a.type === 'acquired_dpa') || null;
  const top3Excluded = new Set([...soonProposedDpaAttrIds]);
  if (isLive) {
    for (const dpa of state.live.dpas || []) {
      if (!dpa.used) top3Excluded.add(dpa.attractionId);
    }
  }
  const topCandidates = findEligibleStandbyCandidates({
    attractions,
    state,
    distancesData,
    visited: visitedInitial,
    reservedDpaAttrIds: top3Excluded,
    t: startMin,
    startMin,
    curArea: startArea,
    curPos: startPos,
    curAttrId: null,
    parkCloseMin,
    endMin,
    nextAnchor: firstAnchor,
    calibration,
    enableLookahead: true,
  });
  const top3 = topCandidates.slice(0, 3).map((c) => ({
    ...c,
    planOrderIndex: plannedIndexMap.has(c.attr.id) ? plannedIndexMap.get(c.attr.id) + 1 : null,
  }));

  const remainingPlanned = rawPlanned
    .filter((tok) => !visitedInitial.has(tok))
    .map((tok) => {
      const planOrderIndex = (plannedIndexMap.get(tok) ?? 0) + 1;
      if (isRestPlanToken(tok)) {
        const restId = extractRestId(tok);
        const rest = getRestaurantById(restId);
        if (!rest) return null;
        const status = isLive ? state.live.restaurantStatusOverrides?.[restId] ?? 'open' : 'open';
        const travel = calcPreciseTravel({
          fromPos: startPos,
          fromArea: startArea,
          toRestId: rest.id,
          toArea: rest.area,
          distancesData,
        });
        const orderMode = state.settings.plannedRestModes?.[rest.id] || getDefaultRestOrderMode(rest);
        const waitInfo = getRestaurantWaitInfo(rest, startMin + travel.walkMin, state, {
          orderMode,
          isNearTerm: true,
          calibration,
        });
        return {
          kind: 'rest',
          token: tok,
          restaurant: rest,
          orderMode,
          status,
          isDpaReserved: false,
          travel,
          waitInfo,
          planOrderIndex,
        };
      }
      const attr = attractionsById.get(tok);
      if (!attr) return null;
      const status = isLive ? state.live.statusOverrides?.[tok] ?? 'open' : 'open';
      const isDpaReserved = reservedDpaAttrIds.has(tok);
      const travel = calcPreciseTravel({
        fromPos: startPos,
        fromArea: startArea,
        toAttrId: attr.id,
        toArea: attr.area,
        distancesData,
      });
      const waitInfo = getWaitInfo(attr, startMin + travel.walkMin, state, true, calibration);
      return {
        kind: 'attr',
        token: tok,
        attr,
        status,
        isDpaReserved,
        travel,
        waitInfo,
        planOrderIndex,
      };
    })
    .filter(Boolean);

  const nextPlanned = remainingPlanned.find((r) => !r.isDpaReserved) || remainingPlanned[0] || null;
  let swapSuggestion = null;
  if (isPlannedMode && nextPlanned && top3.length > 0) {
    const rec = top3[0];
    let reason = '';
    if (nextPlanned.kind === 'rest') {
      if (nextPlanned.status !== 'open') {
        reason = `「${nextPlanned.restaurant.name}」は案内終了のため、先に「${rec.attr.name}」へ入れ替えるのがおすすめです`;
      }
    } else if (rec.attr.id !== nextPlanned.attr.id) {
      if (nextPlanned.status !== 'open') {
        reason = `「${nextPlanned.attr.name}」は現在${nextPlanned.status === 'suspended' ? 'システム調整中' : '案内終了'}のため、先に「${rec.attr.name}」へ入れ替えるのがおすすめです`;
      } else if (nextPlanned.waitInfo.effectiveWait - rec.waitInfo.effectiveWait >= 20) {
        const saved = nextPlanned.waitInfo.effectiveWait - rec.waitInfo.effectiveWait;
        reason = `「${nextPlanned.attr.name}」が混雑（${nextPlanned.waitInfo.effectiveWait}分）しているため、「${rec.attr.name}」（${rec.waitInfo.effectiveWait}分・徒歩${rec.travel.walkMin}分）を先に回ると待ち時間を約${saved}分短縮できます`;
      } else if (
        rec.travel.walkMin + 6 <= nextPlanned.travel.walkMin &&
        rec.waitInfo.effectiveWait <= nextPlanned.waitInfo.effectiveWait + 5
      ) {
        reason = `現在地から「${rec.attr.name}」の方が近い（徒歩${rec.travel.walkMin}分 vs ${nextPlanned.travel.walkMin}分）ため、先に回るのが効率的です`;
      } else if (rec.waitInfo.isLiveOverride && rec.waitInfo.waitDiff >= 15) {
        reason = `「${rec.attr.name}」が通常より${rec.waitInfo.waitDiff}分空いている狙い目のため、先に組み込むのがおすすめです`;
      }
    }
    if (reason) {
      swapSuggestion = {
        reason,
        currentNext: nextPlanned,
        recommended: rec,
        savedWaitMin: Math.max(0, nextPlanned.waitInfo.effectiveWait - rec.waitInfo.effectiveWait),
      };
    }
  }

  const suspendedMusts = isLive
    ? mustAttrs.filter((a) => (state.live.statusOverrides?.[a.id] ?? 'open') === 'suspended')
    : [];

  const result = {
    mode: isLive ? 'live' : 'preplan',
    startMin,
    startArea,
    startPos,
    endMin,
    urgentDpa,
    immediateDpaProposal,
    proTip,
    dpaAlerts: dpaAlerts.slice(0, 3),
    suspendedMusts,
    calibration,
    effectiveCrowdFactor,
    top3,
    nearbyRestaurants,
    timeline,
    dpaStatus,
    planStatus: {
      planMode: isPlannedMode ? 'planned' : 'auto',
      plannedOrder: rawPlanned,
      remainingPlanned,
      nextPlanned,
      swapSuggestion,
    },
    waitSavingTips: [],
    summary: {
      totalTravelMin,
      totalWalkMin,
      transitCount,
      totalWaitMin,
      attractionWaitMin,
      restaurantWaitMin,
      plannedRidesCount,
      acquiredDpaCost: dpaStatus.spentYen,
      acquiredDpaCount: dpaStatus.purchasedCount,
      proposedDpaCost,
      proposedDpaCount,
      totalDpaCost: dpaStatus.spentYen + proposedDpaCost,
      selectedCount,
      mustTotal: mustAttrs.length,
      mustCompleted,
      mustPlanned: mustAchievable - mustCompleted,
      mustAchievable,
      missedMusts,
      areaNames,
    },
  };

  if (!skipTips) {
    result.waitSavingTips = computeWaitSavingTips(state, result, attractionsData, distancesData);
  }

  return result;
}
