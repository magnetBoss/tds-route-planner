/**
 * 東京ディズニーシー 主要19レストラン マスタ＆待ち時間計算ヘルパー
 * （モバイルオーダー／プライオリティ・シーティング時短・実座標対応）
 */

export const RESTAURANTS = [
  // ファンタジースプリングス
  {
    id: 'arendelle_royal_banquet',
    name: 'アレンデール・ロイヤルバンケット',
    shortLabel: 'アレンデール',
    area: 'fantasy_springs',
    serviceType: 'counter',
    mobileOrder: true,
    prioritySeating: false,
    mealDurationMin: 40,
    lat: 35.62968,
    lng: 139.87778,
    nearestJunction: 'j_fs_frozen',
    aliases: ['アレンデールロイヤルバンケット', 'ロイヤルバンケット'],
    baseWaitByHour: {
      '09': 15, '10': 30, '11': 55, '12': 65, '13': 55,
      '14': 40, '15': 30, '16': 25, '17': 40, '18': 50,
      '19': 40, '20': 20, '21': 0,
    },
  },
  {
    id: 'snuggly_duckling',
    name: 'スナグリーダックリング',
    shortLabel: 'スナグリー',
    area: 'fantasy_springs',
    serviceType: 'counter',
    mobileOrder: true,
    prioritySeating: false,
    mealDurationMin: 35,
    lat: 35.62888,
    lng: 139.87922,
    nearestJunction: 'j_fs_plaza',
    aliases: ['スナグリーダックリング'],
    baseWaitByHour: {
      '09': 10, '10': 25, '11': 50, '12': 60, '13': 50,
      '14': 35, '15': 25, '16': 20, '17': 35, '18': 45,
      '19': 35, '20': 15, '21': 0,
    },
  },
  {
    id: 'lookout_cookout',
    name: 'ルックアウト・クックアウト',
    shortLabel: 'ルックアウト',
    area: 'fantasy_springs',
    serviceType: 'counter',
    mobileOrder: true,
    prioritySeating: false,
    mealDurationMin: 30,
    lat: 35.62852,
    lng: 139.87855,
    nearestJunction: 'j_fs_peterpan',
    aliases: ['ルックアウトクックアウト'],
    baseWaitByHour: {
      '09': 10, '10': 20, '11': 45, '12': 50, '13': 45,
      '14': 30, '15': 25, '16': 20, '17': 30, '18': 35,
      '19': 25, '20': 15, '21': 0,
    },
  },

  // メディテレーニアンハーバー
  {
    id: 'zambini_brothers',
    name: 'ザンビーニ・ブラザーズ・リストランテ',
    shortLabel: 'ザンビーニ',
    area: 'mediterranean_harbor',
    serviceType: 'counter',
    mobileOrder: true,
    prioritySeating: false,
    mealDurationMin: 35,
    lat: 35.62728,
    lng: 139.88638,
    nearestJunction: 'j_harbor_west',
    aliases: ['ザンビーニブラザーズリストランテ', 'ザンビーニ'],
    baseWaitByHour: {
      '09': 10, '10': 20, '11': 40, '12': 50, '13': 45,
      '14': 30, '15': 20, '16': 20, '17': 30, '18': 40,
      '19': 30, '20': 15, '21': 0,
    },
  },
  {
    id: 'cafe_portofino',
    name: 'カフェ・ポルトフィーノ',
    shortLabel: 'ポルトフィーノ',
    area: 'mediterranean_harbor',
    serviceType: 'buffeteria',
    mobileOrder: false,
    prioritySeating: false,
    mealDurationMin: 40,
    lat: 35.62695,
    lng: 139.88725,
    nearestJunction: 'j_harbor_west',
    aliases: ['カフェポルトフィーノ', 'ポルトフィーノ'],
    baseWaitByHour: {
      '09': 5, '10': 15, '11': 35, '12': 45, '13': 40,
      '14': 25, '15': 15, '16': 15, '17': 25, '18': 35,
      '19': 25, '20': 15, '21': 0,
    },
  },
  {
    id: 'mamma_biscottis',
    name: 'マンマ・ビスコッティーズ・ベーカリー',
    shortLabel: 'マンマ',
    area: 'mediterranean_harbor',
    serviceType: 'counter',
    mobileOrder: false,
    prioritySeating: false,
    mealDurationMin: 25,
    lat: 35.62662,
    lng: 139.88842,
    nearestJunction: 'j_harbor_plaza',
    aliases: ['マンマビスコッティーズベーカリー', 'マンマビスコッティーズ'],
    baseWaitByHour: {
      '09': 25, '10': 25, '11': 30, '12': 30, '13': 25,
      '14': 20, '15': 20, '16': 20, '17': 20, '18': 20,
      '19': 15, '20': 10, '21': 0,
    },
  },
  {
    id: 'magellans',
    name: 'マゼランズ',
    shortLabel: 'マゼランズ',
    area: 'mediterranean_harbor',
    serviceType: 'table',
    mobileOrder: false,
    prioritySeating: true,
    mealDurationMin: 75,
    lat: 35.62582,
    lng: 139.88592,
    nearestJunction: 'j_ponte_vecchio',
    aliases: ['マゼランズ'],
    baseWaitByHour: {
      '09': 10, '10': 15, '11': 45, '12': 60, '13': 55,
      '14': 35, '15': 25, '16': 25, '17': 45, '18': 55,
      '19': 45, '20': 20, '21': 0,
    },
  },
  {
    id: 'canaletto',
    name: 'リストランテ・ディ・カナレット',
    shortLabel: 'カナレット',
    area: 'mediterranean_harbor',
    serviceType: 'table',
    mobileOrder: false,
    prioritySeating: true,
    mealDurationMin: 60,
    lat: 35.62562,
    lng: 139.88798,
    nearestJunction: 'j_harbor_east',
    aliases: ['リストランテディカナレット', 'カナレット'],
    baseWaitByHour: {
      '09': 10, '10': 20, '11': 50, '12': 65, '13': 60,
      '14': 40, '15': 25, '16': 30, '17': 50, '18': 60,
      '19': 50, '20': 20, '21': 0,
    },
  },

  // アメリカンウォーターフロント
  {
    id: 'new_york_deli',
    name: 'ニューヨーク・デリ',
    shortLabel: 'NYデリ',
    area: 'american_waterfront',
    serviceType: 'counter',
    mobileOrder: true,
    prioritySeating: false,
    mealDurationMin: 35,
    lat: 35.62492,
    lng: 139.88795,
    nearestJunction: 'j_awf_plaza',
    aliases: ['ニューヨークデリ', 'NYデリ'],
    baseWaitByHour: {
      '09': 10, '10': 20, '11': 45, '12': 55, '13': 50,
      '14': 35, '15': 25, '16': 25, '17': 35, '18': 45,
      '19': 35, '20': 15, '21': 0,
    },
  },
  {
    id: 'cape_cod_cookoff',
    name: 'ケープコッド・クックオフ',
    shortLabel: 'クックオフ',
    area: 'american_waterfront',
    serviceType: 'counter',
    mobileOrder: true,
    prioritySeating: false,
    mealDurationMin: 35,
    lat: 35.62388,
    lng: 139.88432,
    nearestJunction: 'j_capecod',
    aliases: ['ケープコッドクックオフ', 'クックオフ'],
    baseWaitByHour: {
      '09': 10, '10': 20, '11': 40, '12': 50, '13': 45,
      '14': 30, '15': 20, '16': 20, '17': 30, '18': 35,
      '19': 25, '20': 15, '21': 0,
    },
  },
  {
    id: 'dockside_diner',
    name: 'ドックサイドダイナー',
    shortLabel: 'ドックサイド',
    area: 'american_waterfront',
    serviceType: 'counter',
    mobileOrder: true,
    prioritySeating: false,
    mealDurationMin: 30,
    lat: 35.62362,
    lng: 139.88665,
    nearestJunction: 'j_awf_dock',
    aliases: ['ドックサイドダイナー'],
    baseWaitByHour: {
      '09': 10, '10': 15, '11': 35, '12': 45, '13': 40,
      '14': 25, '15': 20, '16': 20, '17': 25, '18': 35,
      '19': 25, '20': 15, '21': 0,
    },
  },
  {
    id: 'sakura',
    name: 'レストラン櫻',
    shortLabel: '櫻',
    area: 'american_waterfront',
    serviceType: 'table',
    mobileOrder: false,
    prioritySeating: true,
    mealDurationMin: 55,
    lat: 35.62472,
    lng: 139.88695,
    nearestJunction: 'j_awf_plaza',
    aliases: ['レストラン櫻', '櫻'],
    baseWaitByHour: {
      '09': 5, '10': 15, '11': 45, '12': 60, '13': 55,
      '14': 35, '15': 20, '16': 25, '17': 45, '18': 55,
      '19': 45, '20': 20, '21': 0,
    },
  },
  {
    id: 'ss_columbia_dining',
    name: 'S.S.コロンビア・ダイニングルーム',
    shortLabel: 'SSダイニング',
    area: 'american_waterfront',
    serviceType: 'table',
    mobileOrder: false,
    prioritySeating: true,
    mealDurationMin: 70,
    lat: 35.62328,
    lng: 139.88578,
    nearestJunction: 'j_awf_dock',
    aliases: ['SSコロンビアダイニングルーム', 'コロンビアダイニング'],
    baseWaitByHour: {
      '09': 5, '10': 15, '11': 45, '12': 60, '13': 55,
      '14': 35, '15': 25, '16': 25, '17': 45, '18': 55,
      '19': 45, '20': 20, '21': 0,
    },
  },

  // ポートディスカバリー
  {
    id: 'horizon_bay',
    name: 'ホライズンベイ・レストラン',
    shortLabel: 'ホライズンベイ',
    area: 'port_discovery',
    serviceType: 'buffeteria',
    mobileOrder: false,
    prioritySeating: true,
    mealDurationMin: 45,
    lat: 35.62505,
    lng: 139.88252,
    nearestJunction: 'j_port_discovery',
    aliases: ['ホライズンベイレストラン', 'ホライズンベイ'],
    baseWaitByHour: {
      '09': 5, '10': 15, '11': 40, '12': 50, '13': 45,
      '14': 30, '15': 20, '16': 20, '17': 35, '18': 40,
      '19': 30, '20': 15, '21': 0,
    },
  },

  // ロストリバーデルタ
  {
    id: 'yucatan_base_camp',
    name: 'ユカタン・ベースキャンプ・グリル',
    shortLabel: 'ユカタン',
    area: 'lost_river_delta',
    serviceType: 'counter',
    mobileOrder: true,
    prioritySeating: false,
    mealDurationMin: 35,
    lat: 35.62712,
    lng: 139.88042,
    nearestJunction: 'j_lrd_north',
    aliases: ['ユカタンベースキャンプグリル', 'ユカタン'],
    baseWaitByHour: {
      '09': 5, '10': 15, '11': 35, '12': 45, '13': 40,
      '14': 25, '15': 15, '16': 15, '17': 25, '18': 35,
      '19': 25, '20': 15, '21': 0,
    },
  },
  {
    id: 'miguels_eldorado',
    name: 'ミゲルズ・エルドラド・キャンティーナ',
    shortLabel: 'ミゲルズ',
    area: 'lost_river_delta',
    serviceType: 'counter',
    mobileOrder: true,
    prioritySeating: false,
    mealDurationMin: 35,
    lat: 35.62618,
    lng: 139.88128,
    nearestJunction: 'j_lrd_south',
    aliases: ['ミゲルズエルドラドキャンティーナ', 'ミゲルズ'],
    baseWaitByHour: {
      '09': 5, '10': 15, '11': 30, '12': 40, '13': 35,
      '14': 20, '15': 15, '16': 15, '17': 20, '18': 30,
      '19': 20, '20': 10, '21': 0,
    },
  },

  // アラビアンコースト
  {
    id: 'casbah_food_court',
    name: 'カスバ・フードコート',
    shortLabel: 'カスバ',
    area: 'arabian_coast',
    serviceType: 'counter',
    mobileOrder: true,
    prioritySeating: false,
    mealDurationMin: 35,
    lat: 35.62858,
    lng: 139.88192,
    nearestJunction: 'j_arabian',
    aliases: ['カスバフードコート', 'カスバ'],
    baseWaitByHour: {
      '09': 5, '10': 15, '11': 35, '12': 45, '13': 40,
      '14': 25, '15': 15, '16': 15, '17': 25, '18': 35,
      '19': 25, '20': 15, '21': 0,
    },
  },

  // マーメイドラグーン
  {
    id: 'sebastians_calypso',
    name: 'セバスチャンのカリプソキッチン',
    shortLabel: 'カリプソ',
    area: 'mermaid_lagoon',
    serviceType: 'counter',
    mobileOrder: true,
    prioritySeating: false,
    mealDurationMin: 30,
    lat: 35.62728,
    lng: 139.88322,
    nearestJunction: 'j_mermaid',
    aliases: ['セバスチャンのカリプソキッチン', 'カリプソキッチン'],
    baseWaitByHour: {
      '09': 5, '10': 15, '11': 35, '12': 45, '13': 40,
      '14': 25, '15': 20, '16': 15, '17': 25, '18': 30,
      '19': 20, '20': 10, '21': 0,
    },
  },

  // ミステリアスアイランド
  {
    id: 'vulcania',
    name: 'ヴォルケイニア・レストラン',
    shortLabel: 'ヴォルケイニア',
    area: 'mysterious_island',
    serviceType: 'buffeteria',
    mobileOrder: false,
    prioritySeating: false,
    mealDurationMin: 40,
    lat: 35.62612,
    lng: 139.88462,
    nearestJunction: 'j_mi_center',
    aliases: ['ヴォルケイニアレストラン', 'ヴォルケイニア'],
    baseWaitByHour: {
      '09': 5, '10': 15, '11': 40, '12': 50, '13': 45,
      '14': 30, '15': 20, '16': 20, '17': 30, '18': 40,
      '19': 30, '20': 15, '21': 0,
    },
  },
];

export const RESTAURANTS_BY_ID = new Map(RESTAURANTS.map((r) => [r.id, r]));

export function getRestaurantById(id) {
  return RESTAURANTS_BY_ID.get(id) || null;
}

function getHourKey(min) {
  const hour = Math.max(9, Math.min(20, Math.floor(min / 60)));
  return String(hour).padStart(2, '0');
}

/**
 * レストランの予想待ち時間・MO/PS適用後待ち時間を算出する
 * @param {object} rest
 * @param {number} arrivalMin
 * @param {object} state
 * @param {object} [opts]
 */
export function getRestaurantWaitInfo(
  rest,
  arrivalMin,
  state,
  { orderMode = 'standby', isNearTerm = true, calibration = null } = {}
) {
  const hourKey = getHourKey(arrivalMin);
  const baseWait = rest.baseWaitByHour?.[hourKey] ?? 20;
  const crowdMult = state.settings.crowdMultiplier ?? 1.0;
  const weatherMult = state.settings.weather === 'rain' ? 1.12 : 1.0;

  const baselineExpected = Math.round(baseWait * crowdMult * weatherMult);
  const calibratedExpected = calibration?.active
    ? Math.max(5, Math.round(baselineExpected * calibration.factor))
    : baselineExpected;

  const overrideVal = state.live?.restaurantWaitOverrides?.[rest.id];
  const isLiveOverride = Boolean(
    state.live?.active &&
      isNearTerm &&
      typeof overrideVal === 'number' &&
      Number.isFinite(overrideVal) &&
      overrideVal >= 0
  );

  const standbyWait = isLiveOverride ? Math.round(overrideVal) : calibratedExpected;

  let effectiveWait = standbyWait;
  if (orderMode === 'mobile_order' && rest.mobileOrder) {
    effectiveWait = Math.min(standbyWait, 8);
  } else if (orderMode === 'priority_seating' && rest.prioritySeating) {
    effectiveWait = Math.min(standbyWait, 10);
  }

  return {
    baseWait,
    expectedWait: calibratedExpected,
    standbyWait,
    effectiveWait,
    savedByBookingMin: Math.max(0, standbyWait - effectiveWait),
    isLiveOverride,
    orderMode,
  };
}

export function isRestPlanToken(token) {
  return typeof token === 'string' && token.startsWith('rest:');
}

export function toRestPlanToken(restId) {
  return `rest:${restId}`;
}

export function extractRestId(token) {
  return isRestPlanToken(token) ? token.slice(5) : null;
}

export function getDefaultRestOrderMode(rest) {
  return rest?.mobileOrder ? 'mobile_order' : rest?.prioritySeating ? 'priority_seating' : 'standby';
}
