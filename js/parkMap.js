/**
 * 東京ディズニーシー インタラクティブマップ座標・歩道ネットワーク・最短経路計算
 */
import { RESTAURANTS } from './restaurants.js';

export const VIEWBOX = { width: 540, height: 660 };

// 徒歩速度（園内の人混み・橋・坂道を考慮した実測相当: 68m/分）
export const WALK_SPEED_M_PER_MIN = 68;

// 投影パラメータ（エントランス下部、ファンタジースプリングス上部、実縮尺ベース）
const PROJ = {
  lat0: 35.6265,
  lng0: 139.884,
  cosA: Math.cos((15 * Math.PI) / 180),
  sinA: Math.sin((15 * Math.PI) / 180),
  mPerDegLat: 111000,
  mPerDegLng: 90220,
  uCenter: -57,
  vCenter: -67,
  scale: 0.44,
  cx: 270,
  cy: 330,
};

// パーク敷地境界（GPSの園内判定用）
export const PARK_BOUNDS = {
  minLat: 35.619,
  maxLat: 35.635,
  minLng: 139.872,
  maxLng: 139.896,
};

/**
 * 緯度経度をSVGマップ座標 (x, y) へ変換する
 * @param {number} lat
 * @param {number} lng
 * @returns {{ x: number, y: number }}
 */
export function latLngToMapXY(lat, lng) {
  const mn = (lat - PROJ.lat0) * PROJ.mPerDegLat;
  const me = (lng - PROJ.lng0) * PROJ.mPerDegLng;
  const u = mn * PROJ.cosA + me * PROJ.sinA;
  const v = me * PROJ.cosA - mn * PROJ.sinA;
  return {
    x: Number((PROJ.cx + (u - PROJ.uCenter) * PROJ.scale).toFixed(1)),
    y: Number((PROJ.cy + (v - PROJ.vCenter) * PROJ.scale).toFixed(1)),
  };
}

/**
 * SVGマップ座標 (x, y) を緯度経度へ逆変換する
 * @param {number} x
 * @param {number} y
 * @returns {{ lat: number, lng: number }}
 */
export function mapXYToLatLng(x, y) {
  const u = (x - PROJ.cx) / PROJ.scale + PROJ.uCenter;
  const v = (y - PROJ.cy) / PROJ.scale + PROJ.vCenter;
  const mn = u * PROJ.cosA - v * PROJ.sinA;
  const me = u * PROJ.sinA + v * PROJ.cosA;
  return {
    lat: Number((PROJ.lat0 + mn / PROJ.mPerDegLat).toFixed(6)),
    lng: Number((PROJ.lng0 + me / PROJ.mPerDegLng).toFixed(6)),
  };
}

/**
 * 座標が東京ディズニーシー園内かどうかを判定する
 * @param {number} lat
 * @param {number} lng
 * @returns {boolean}
 */
export function isInsidePark(lat, lng) {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= PARK_BOUNDS.minLat &&
    lat <= PARK_BOUNDS.maxLat &&
    lng >= PARK_BOUNDS.minLng &&
    lng <= PARK_BOUNDS.maxLng
  );
}

/**
 * 2点間の距離（メートル）をヒュベニ/ハバーサイン近似で計算する
 * @param {number} lat1
 * @param {number} lng1
 * @param {number} lat2
 * @param {number} lng2
 * @returns {number}
 */
export function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLng = (lng2 - lng1) * toRad;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// 全19アトラクションの実座標
export const ATTRACTION_COORDS = {
  frozen_journey: {
    lat: 35.62994,
    lng: 139.87725,
    area: 'fantasy_springs',
    shortLabel: 'アナ雪',
    labelDx: 0,
    labelDy: -18,
  },
  rapunzel_lantern: {
    lat: 35.62898,
    lng: 139.87965,
    area: 'fantasy_springs',
    shortLabel: 'ラプンツェル',
    labelDx: 42,
    labelDy: -10,
  },
  peter_pan: {
    lat: 35.62865,
    lng: 139.87825,
    area: 'fantasy_springs',
    shortLabel: 'ピーターパン',
    labelDx: -36,
    labelDy: -16,
  },
  tinkerbell_buggy: {
    lat: 35.6282,
    lng: 139.87895,
    area: 'fantasy_springs',
    shortLabel: 'ビジーバギー',
    labelDx: -42,
    labelDy: 14,
  },
  soaring: {
    lat: 35.62769,
    lng: 139.88543,
    area: 'mediterranean_harbor',
    shortLabel: 'ソアリン',
    labelDx: 38,
    labelDy: -14,
  },
  venetian_gondolas: {
    lat: 35.62545,
    lng: 139.88785,
    area: 'mediterranean_harbor',
    shortLabel: 'ゴンドラ',
    labelDx: 40,
    labelDy: 12,
  },
  toy_story_mania: {
    lat: 35.62458,
    lng: 139.88912,
    area: 'american_waterfront',
    shortLabel: 'トイマニ',
    labelDx: 36,
    labelDy: 16,
  },
  tower_of_terror: {
    lat: 35.6241,
    lng: 139.88827,
    area: 'american_waterfront',
    shortLabel: 'タワテラ',
    labelDx: -38,
    labelDy: 14,
  },
  turtle_talk: {
    lat: 35.62315,
    lng: 139.88545,
    area: 'american_waterfront',
    shortLabel: 'タートル',
    labelDx: -34,
    labelDy: -16,
  },
  nemo_searider: {
    lat: 35.62445,
    lng: 139.88255,
    area: 'port_discovery',
    shortLabel: 'シーライダー',
    labelDx: -36,
    labelDy: -16,
  },
  indiana_jones: {
    lat: 35.62645,
    lng: 139.87995,
    area: 'lost_river_delta',
    shortLabel: 'インディ',
    labelDx: -36,
    labelDy: -16,
  },
  raging_spirits: {
    lat: 35.62771,
    lng: 139.88079,
    area: 'lost_river_delta',
    shortLabel: 'レイジング',
    labelDx: 0,
    labelDy: -18,
  },
  sindbad: {
    lat: 35.62875,
    lng: 139.88162,
    area: 'arabian_coast',
    shortLabel: 'シンドバッド',
    labelDx: 38,
    labelDy: -16,
  },
  magic_lamp_theater: {
    lat: 35.62825,
    lng: 139.88225,
    area: 'arabian_coast',
    shortLabel: 'マジックランプ',
    labelDx: 42,
    labelDy: 2,
  },
  jasmine_carpets: {
    lat: 35.62845,
    lng: 139.88275,
    area: 'arabian_coast',
    shortLabel: 'ジャスミン',
    labelDx: 42,
    labelDy: 18,
  },
  flounder_coaster: {
    lat: 35.62705,
    lng: 139.88295,
    area: 'mermaid_lagoon',
    shortLabel: 'フランダー',
    labelDx: -38,
    labelDy: 14,
  },
  scuttle_scooters: {
    lat: 35.62735,
    lng: 139.8828,
    area: 'mermaid_lagoon',
    shortLabel: 'スカットル',
    labelDx: 38,
    labelDy: -14,
  },
  journey_to_center: {
    lat: 35.62565,
    lng: 139.88435,
    area: 'mysterious_island',
    shortLabel: 'センター',
    labelDx: -42,
    labelDy: 14,
  },
  '20000_leagues': {
    lat: 35.62615,
    lng: 139.8841,
    area: 'mysterious_island',
    shortLabel: '海底2万マイル',
    labelDx: 40,
    labelDy: -14,
  },
};

// エリア中心座標（9エリア）
export const AREA_CENTERS = {
  entrance: { lat: 35.62593, lng: 139.89016, label: 'エントランス' },
  mediterranean_harbor: { lat: 35.62685, lng: 139.8872, label: 'メディテレーニアンハーバー' },
  american_waterfront: { lat: 35.6241, lng: 139.8872, label: 'アメリカンウォーターフロント' },
  port_discovery: { lat: 35.6246, lng: 139.8827, label: 'ポートディスカバリー' },
  lost_river_delta: { lat: 35.627, lng: 139.8806, label: 'ロストリバーデルタ' },
  arabian_coast: { lat: 35.62845, lng: 139.8822, label: 'アラビアンコースト' },
  mermaid_lagoon: { lat: 35.62715, lng: 139.8829, label: 'マーメイドラグーン' },
  mysterious_island: { lat: 35.6259, lng: 139.88425, label: 'ミステリアスアイランド' },
  fantasy_springs: { lat: 35.62895, lng: 139.8786, label: 'ファンタジースプリングス' },
};

// 園内主要歩道ジャンクション（海や火山の障害物を避けた実歩行ルート）
export const JUNCTION_NODES = {
  j_entrance: { lat: 35.62593, lng: 139.89016, area: 'entrance', label: 'エントランス' },
  j_harbor_plaza: { lat: 35.6264, lng: 139.8886, area: 'mediterranean_harbor', label: 'ハーバー広場' },
  j_harbor_east: { lat: 35.6256, lng: 139.8877, area: 'mediterranean_harbor', label: 'ゴンドラ方面橋' },
  j_harbor_west: { lat: 35.62745, lng: 139.8861, area: 'mediterranean_harbor', label: 'ザンビーニ坂下' },
  j_ponte_vecchio: { lat: 35.62535, lng: 139.88645, area: 'mediterranean_harbor', label: 'ポンテ・ヴェッキオ' },
  j_awf_plaza: { lat: 35.6245, lng: 139.8884, area: 'american_waterfront', label: 'ウォーターフロントパーク' },
  j_awf_dock: { lat: 35.6234, lng: 139.8861, area: 'american_waterfront', label: 'S.S.コロンビア前' },
  j_capecod: { lat: 35.6238, lng: 139.8841, area: 'american_waterfront', label: 'ケープコッド' },
  j_port_discovery: { lat: 35.6247, lng: 139.8828, area: 'port_discovery', label: 'ポートディスカバリー' },
  j_mi_center: { lat: 35.6259, lng: 139.88425, area: 'mysterious_island', label: 'ミステリアスアイランド' },
  j_mermaid: { lat: 35.62715, lng: 139.883, area: 'mermaid_lagoon', label: 'マーメイドラグーン' },
  j_lrd_south: { lat: 35.62635, lng: 139.8809, area: 'lost_river_delta', label: 'ロストリバー橋南' },
  j_lrd_north: { lat: 35.62755, lng: 139.88055, area: 'lost_river_delta', label: 'ロストリバー北' },
  j_arabian: { lat: 35.62835, lng: 139.8821, area: 'arabian_coast', label: 'アラビアンコースト広場' },
  j_fs_gate: { lat: 35.62825, lng: 139.88015, area: 'fantasy_springs', label: 'FS入口トンネル' },
  j_fs_plaza: { lat: 35.62875, lng: 139.8794, area: 'fantasy_springs', label: 'FS中央広場' },
  j_fs_peterpan: { lat: 35.6285, lng: 139.87845, area: 'fantasy_springs', label: 'ネバーランド' },
  j_fs_frozen: { lat: 35.62965, lng: 139.8777, area: 'fantasy_springs', label: 'アレンデール城前' },
};

// 歩道エッジ（実際の歩行可能経路・迂回率1.12倍を加味）
export const WALKWAY_EDGES = [
  // エントランス・ハーバー外周
  ['j_entrance', 'j_harbor_plaza'],
  ['j_harbor_plaza', 'j_harbor_east'],
  ['j_harbor_plaza', 'j_harbor_west'],
  ['j_harbor_east', 'j_ponte_vecchio'],
  ['j_harbor_east', 'j_awf_plaza'],
  ['j_harbor_west', 'j_mi_center'],
  ['j_ponte_vecchio', 'j_mi_center'],
  ['j_ponte_vecchio', 'j_awf_plaza'],
  ['j_ponte_vecchio', 'j_capecod'],
  // アメリカンウォーターフロント〜ポートディスカバリー
  ['j_awf_plaza', 'j_awf_dock'],
  ['j_awf_dock', 'j_capecod'],
  ['j_capecod', 'j_port_discovery'],
  // ミステリアスアイランドトンネル網
  ['j_port_discovery', 'j_mi_center'],
  ['j_mi_center', 'j_mermaid'],
  ['j_port_discovery', 'j_lrd_south'],
  // マーメイドラグーン〜アラビアン〜ロストリバーデルタ
  ['j_mermaid', 'j_arabian'],
  ['j_mermaid', 'j_lrd_north'],
  ['j_lrd_south', 'j_lrd_north'],
  ['j_lrd_north', 'j_arabian'],
  // ファンタジースプリングス接続
  ['j_lrd_north', 'j_fs_gate'],
  ['j_arabian', 'j_fs_gate'],
  ['j_fs_gate', 'j_fs_plaza'],
  ['j_fs_plaza', 'j_fs_peterpan'],
  ['j_fs_plaza', 'j_fs_frozen'],
  ['j_fs_peterpan', 'j_fs_frozen'],

  // 各アトラクション → 最寄り歩道ジャンクション
  ['attr:soaring', 'j_harbor_west'],
  ['attr:soaring', 'j_mi_center'],
  ['attr:venetian_gondolas', 'j_harbor_east'],
  ['attr:venetian_gondolas', 'j_harbor_plaza'],
  ['attr:toy_story_mania', 'j_awf_plaza'],
  ['attr:tower_of_terror', 'j_awf_plaza'],
  ['attr:tower_of_terror', 'j_awf_dock'],
  ['attr:turtle_talk', 'j_awf_dock'],
  ['attr:nemo_searider', 'j_port_discovery'],
  ['attr:journey_to_center', 'j_mi_center'],
  ['attr:20000_leagues', 'j_mi_center'],
  ['attr:flounder_coaster', 'j_mermaid'],
  ['attr:scuttle_scooters', 'j_mermaid'],
  ['attr:indiana_jones', 'j_lrd_south'],
  ['attr:indiana_jones', 'j_lrd_north'],
  ['attr:raging_spirits', 'j_lrd_north'],
  ['attr:raging_spirits', 'j_fs_gate'],
  ['attr:sindbad', 'j_arabian'],
  ['attr:magic_lamp_theater', 'j_arabian'],
  ['attr:jasmine_carpets', 'j_arabian'],
  ['attr:jasmine_carpets', 'j_mermaid'],
  ['attr:rapunzel_lantern', 'j_fs_plaza'],
  ['attr:rapunzel_lantern', 'j_fs_gate'],
  ['attr:tinkerbell_buggy', 'j_fs_peterpan'],
  ['attr:tinkerbell_buggy', 'j_fs_plaza'],
  ['attr:peter_pan', 'j_fs_peterpan'],
  ['attr:frozen_journey', 'j_fs_frozen'],
];

// エリア中心 → 最寄りジャンクション
const AREA_ANCHOR_JUNCTIONS = {
  entrance: 'j_entrance',
  mediterranean_harbor: 'j_harbor_plaza',
  american_waterfront: 'j_awf_plaza',
  port_discovery: 'j_port_discovery',
  lost_river_delta: 'j_lrd_north',
  arabian_coast: 'j_arabian',
  mermaid_lagoon: 'j_mermaid',
  mysterious_island: 'j_mi_center',
  fantasy_springs: 'j_fs_plaza',
};

// 全ノード・重み付き隣接リストを事前構築
const GRAPH_NODES = new Map();
const GRAPH_ADJ = new Map();

function ensureNode(id, data) {
  if (!GRAPH_NODES.has(id)) {
    const xy = latLngToMapXY(data.lat, data.lng);
    GRAPH_NODES.set(id, { ...data, id, x: xy.x, y: xy.y });
    GRAPH_ADJ.set(id, []);
  }
}

for (const [id, data] of Object.entries(JUNCTION_NODES)) {
  ensureNode(id, data);
}
for (const [attrId, data] of Object.entries(ATTRACTION_COORDS)) {
  ensureNode(`attr:${attrId}`, { ...data, label: data.shortLabel });
}

export const RESTAURANT_COORDS = {};
for (const rest of RESTAURANTS) {
  const xy = latLngToMapXY(rest.lat, rest.lng);
  RESTAURANT_COORDS[rest.id] = {
    lat: rest.lat,
    lng: rest.lng,
    x: xy.x,
    y: xy.y,
    area: rest.area,
    shortLabel: rest.shortLabel,
  };
  ensureNode(`rest:${rest.id}`, {
    lat: rest.lat,
    lng: rest.lng,
    area: rest.area,
    label: rest.shortLabel,
  });
}

const DETOUR_FACTOR = 1.12;
const ALL_EDGES = [
  ...WALKWAY_EDGES,
  ...RESTAURANTS.map((r) => [`rest:${r.id}`, r.nearestJunction]),
];
for (const [u, v] of ALL_EDGES) {
  const nu = GRAPH_NODES.get(u);
  const nv = GRAPH_NODES.get(v);
  if (!nu || !nv) continue;
  const distM = haversineMeters(nu.lat, nu.lng, nv.lat, nv.lng) * DETOUR_FACTOR;
  GRAPH_ADJ.get(u).push({ to: v, distM });
  GRAPH_ADJ.get(v).push({ to: u, distM });
}

/**
 * 任意の (lat, lng) から最も近いパークエリアを特定する
 * @param {number} lat
 * @param {number} lng
 * @returns {{ areaId: string, distanceM: number }}
 */
export function getNearestArea(lat, lng) {
  let bestArea = 'entrance';
  let bestDist = Infinity;

  for (const [areaId, center] of Object.entries(AREA_CENTERS)) {
    const d = haversineMeters(lat, lng, center.lat, center.lng);
    if (d < bestDist) {
      bestDist = d;
      bestArea = areaId;
    }
  }
  return { areaId: bestArea, distanceM: Math.round(bestDist) };
}

/**
 * 任意の (lat, lng) に対する分かりやすい現在地ラベルを返す
 * @param {number} lat
 * @param {number} lng
 * @param {Array<object>} attractions
 * @param {object} areaNames
 * @returns {string}
 */
export function getLocationLabel(lat, lng, attractions = [], areaNames = {}) {
  let bestAttr = null;
  let bestAttrDist = Infinity;
  for (const attr of attractions) {
    const c = ATTRACTION_COORDS[attr.id];
    if (!c) continue;
    const d = haversineMeters(lat, lng, c.lat, c.lng);
    if (d < bestAttrDist) {
      bestAttrDist = d;
      bestAttr = attr;
    }
  }
  if (bestAttr && bestAttrDist <= 65) {
    return `${bestAttr.name}付近`;
  }
  const { areaId } = getNearestArea(lat, lng);
  return `${areaNames[areaId] || AREA_CENTERS[areaId]?.label || areaId}付近`;
}

/**
 * 始点・終点仕様から、グラフ上の接続候補ノードリストを解決する
 */
function resolveEndpoint(spec) {
  if (!spec) return null;
  if (spec.attractionId && GRAPH_NODES.has(`attr:${spec.attractionId}`)) {
    const id = `attr:${spec.attractionId}`;
    const node = GRAPH_NODES.get(id);
    return {
      fixedNodeId: id,
      lat: node.lat,
      lng: node.lng,
      x: node.x,
      y: node.y,
      area: node.area,
    };
  }
  if (spec.restaurantId && GRAPH_NODES.has(`rest:${spec.restaurantId}`)) {
    const id = `rest:${spec.restaurantId}`;
    const node = GRAPH_NODES.get(id);
    return {
      fixedNodeId: id,
      lat: node.lat,
      lng: node.lng,
      x: node.x,
      y: node.y,
      area: node.area,
    };
  }
  if (typeof spec.lat === 'number' && typeof spec.lng === 'number') {
    const xy = latLngToMapXY(spec.lat, spec.lng);
    // 最も近い歩道ジャンクション/施設ノード2つへ接続
    const ranked = [];
    for (const [id, node] of GRAPH_NODES.entries()) {
      const d = haversineMeters(spec.lat, spec.lng, node.lat, node.lng) * DETOUR_FACTOR;
      ranked.push({ id, distM: d });
    }
    ranked.sort((a, b) => a.distM - b.distM);
    const { areaId } = getNearestArea(spec.lat, spec.lng);
    return {
      fixedNodeId: null,
      lat: spec.lat,
      lng: spec.lng,
      x: xy.x,
      y: xy.y,
      area: areaId,
      links: ranked.slice(0, 2),
    };
  }
  if (spec.areaId && AREA_ANCHOR_JUNCTIONS[spec.areaId]) {
    const id = AREA_ANCHOR_JUNCTIONS[spec.areaId];
    const node = GRAPH_NODES.get(id);
    return {
      fixedNodeId: id,
      lat: node.lat,
      lng: node.lng,
      x: node.x,
      y: node.y,
      area: node.area,
    };
  }
  return null;
}

/**
 * 歩道ネットワーク上でダイクストラ法により最短徒歩時間と経路ポリラインを算出する
 * @param {object} fromSpec { attractionId } | { areaId } | { lat, lng }
 * @param {object} toSpec { attractionId } | { areaId } | { lat, lng }
 */
export function findShortestRoute(fromSpec, toSpec) {
  const fromEp = resolveEndpoint(fromSpec);
  const toEp = resolveEndpoint(toSpec);
  if (!fromEp || !toEp) return null;

  // 同一ノード or 近接座標（35m未満）
  if (fromEp.fixedNodeId && fromEp.fixedNodeId === toEp.fixedNodeId) {
    return {
      walkMin: 0,
      distanceM: 0,
      points: [{ x: fromEp.x, y: fromEp.y }],
      viaAreas: [fromEp.area],
    };
  }

  const directDist = haversineMeters(fromEp.lat, fromEp.lng, toEp.lat, toEp.lng);
  if (directDist < 30) {
    return {
      walkMin: 0,
      distanceM: Math.round(directDist),
      points: [
        { x: fromEp.x, y: fromEp.y },
        { x: toEp.x, y: toEp.y },
      ],
      viaAreas: [fromEp.area],
    };
  }

  const dist = new Map();
  const prev = new Map();
  const visited = new Set();

  const START = '__START__';
  const END = '__END__';

  dist.set(START, 0);

  // 一時隣接リスト構築
  const startLinks = fromEp.fixedNodeId
    ? [{ id: fromEp.fixedNodeId, distM: 0 }]
    : fromEp.links;

  const endRevLinks = new Map();
  if (toEp.fixedNodeId) {
    endRevLinks.set(toEp.fixedNodeId, 0);
  } else {
    for (const l of toEp.links) {
      endRevLinks.set(l.id, l.distM);
    }
  }

  // ノード数 ~40 の小規模グラフのためシンプル優先度探索で高速実行
  const queue = [{ id: START, d: 0 }];

  while (queue.length > 0) {
    queue.sort((a, b) => a.d - b.d);
    const { id: u, d } = queue.shift();
    if (visited.has(u)) continue;
    visited.add(u);
    if (u === END) break;

    if (u === START) {
      for (const l of startLinks) {
        if (d + l.distM < (dist.get(l.id) ?? Infinity)) {
          dist.set(l.id, d + l.distM);
          prev.set(l.id, START);
          queue.push({ id: l.id, d: d + l.distM });
        }
      }
      if (!fromEp.fixedNodeId && !toEp.fixedNodeId && directDist < 90) {
        const dd = directDist * DETOUR_FACTOR;
        if (dd < (dist.get(END) ?? Infinity)) {
          dist.set(END, dd);
          prev.set(END, START);
          queue.push({ id: END, d: dd });
        }
      }
      continue;
    }

    if (endRevLinks.has(u)) {
      const toEnd = endRevLinks.get(u);
      if (d + toEnd < (dist.get(END) ?? Infinity)) {
        dist.set(END, d + toEnd);
        prev.set(END, u);
        queue.push({ id: END, d: d + toEnd });
      }
    }

    for (const edge of GRAPH_ADJ.get(u) || []) {
      const nd = d + edge.distM;
      if (nd < (dist.get(edge.to) ?? Infinity)) {
        dist.set(edge.to, nd);
        prev.set(edge.to, u);
        queue.push({ id: edge.to, d: nd });
      }
    }
  }

  const totalMeters = dist.get(END);
  if (!Number.isFinite(totalMeters)) {
    return null;
  }

  const pathIds = [];
  let cur = END;
  while (cur) {
    pathIds.unshift(cur);
    cur = prev.get(cur);
  }

  const points = [];
  const viaAreas = [];
  for (const id of pathIds) {
    if (id === START) {
      points.push({ x: fromEp.x, y: fromEp.y });
      viaAreas.push(fromEp.area);
    } else if (id === END) {
      points.push({ x: toEp.x, y: toEp.y });
      if (viaAreas[viaAreas.length - 1] !== toEp.area) {
        viaAreas.push(toEp.area);
      }
    } else {
      const node = GRAPH_NODES.get(id);
      if (node) {
        const last = points[points.length - 1];
        if (!last || Math.hypot(last.x - node.x, last.y - node.y) > 1.5) {
          points.push({ x: node.x, y: node.y });
        }
        if (viaAreas[viaAreas.length - 1] !== node.area) {
          viaAreas.push(node.area);
        }
      }
    }
  }

  const distanceM = Math.round(totalMeters);
  const walkMin = distanceM < 35 ? 0 : Math.max(1, Math.round(distanceM / WALK_SPEED_M_PER_MIN));

  return {
    walkMin,
    distanceM,
    points,
    viaAreas,
  };
}

/**
 * ポリラインの全長の中間地点 (x, y) を求める（ルート上コールアウト配置用）
 * @param {Array<{x: number, y: number}>} points
 * @returns {{x: number, y: number}|null}
 */
export function getRouteMidpoint(points) {
  if (!Array.isArray(points) || points.length === 0) return null;
  if (points.length === 1) return points[0];

  let total = 0;
  const segLens = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const len = Math.hypot(points[i + 1].x - points[i].x, points[i + 1].y - points[i].y);
    segLens.push(len);
    total += len;
  }
  if (total === 0) return points[0];

  const half = total / 2;
  let acc = 0;
  for (let i = 0; i < segLens.length; i += 1) {
    if (acc + segLens[i] >= half) {
      const ratio = segLens[i] > 0 ? (half - acc) / segLens[i] : 0;
      return {
        x: Number((points[i].x + (points[i + 1].x - points[i].x) * ratio).toFixed(1)),
        y: Number((points[i].y + (points[i + 1].y - points[i].y) * ratio).toFixed(1)),
      };
    }
    acc += segLens[i];
  }
  return points[Math.floor(points.length / 2)];
}

// イラスト調テーマパークマップのレイヤー地形・ランドマーク定義（VIEWBOX 540x660 準拠）
export const MAP_DECOR = {
  // パーク半島全体シルエット（有機的な曲線）
  parkLandPath:
    'M 304 42 C 338 22, 434 22, 456 64 C 474 102, 470 162, 454 202 C 464 238, 460 284, 436 308 C 414 330, 412 364, 428 408 C 446 460, 444 532, 414 584 C 424 612, 416 644, 378 646 L 288 644 C 266 642, 260 612, 274 592 C 232 598, 174 586, 136 554 C 110 532, 128 486, 148 456 C 122 414, 114 352, 134 304 C 154 264, 198 256, 212 224 C 224 192, 258 170, 294 168 C 284 120, 282 62, 304 42 Z',

  areaZones: [
    {
      id: 'fantasy_springs',
      label: 'ファンタジースプリングス',
      labelPos: { x: 432, y: 120 },
      fill: '#ebe6fa',
      stroke: '#b7a7eb',
      path: 'M 308 46 C 344 26, 430 28, 450 66 C 466 98, 464 156, 446 190 C 410 202, 344 202, 308 188 C 296 146, 290 78, 308 46 Z',
    },
    {
      id: 'arabian_coast',
      label: 'アラビアンコースト',
      labelPos: { x: 416, y: 232 },
      fill: '#fdefd3',
      stroke: '#e8c47a',
      path: 'M 340 198 C 384 196, 440 202, 450 232 C 458 264, 446 294, 418 302 C 382 308, 346 298, 336 276 C 330 248, 330 214, 340 198 Z',
    },
    {
      id: 'lost_river_delta',
      label: 'ロストリバーデルタ',
      labelPos: { x: 258, y: 190 },
      fill: '#d4ecd6',
      stroke: '#84c28f',
      path: 'M 226 196 C 254 176, 308 176, 334 196 C 344 222, 338 258, 314 274 C 276 284, 228 278, 212 254 C 204 232, 212 208, 226 196 Z',
    },
    {
      id: 'mermaid_lagoon',
      label: 'マーメイドラグーン',
      labelPos: { x: 382, y: 336 },
      fill: '#fce3ed',
      stroke: '#ea9ec0',
      path: 'M 302 288 C 334 280, 382 286, 398 312 C 406 334, 396 356, 368 362 C 334 366, 300 358, 292 334 C 288 312, 292 296, 302 288 Z',
    },
    {
      id: 'mysterious_island',
      label: 'ミステリアスアイランド',
      labelPos: { x: 280, y: 350 },
      fill: '#d9dfe8',
      stroke: '#9aa7b8',
      path: 'M 238 344 C 266 334, 312 338, 326 364 C 334 388, 324 416, 294 424 C 260 430, 232 414, 228 386 C 224 366, 230 352, 238 344 Z',
    },
    {
      id: 'port_discovery',
      label: 'ポートディスカバリー',
      labelPos: { x: 162, y: 302 },
      fill: '#d3f0f8',
      stroke: '#79cde3',
      path: 'M 138 298 C 166 280, 214 284, 228 312 C 236 338, 228 368, 200 378 C 166 384, 134 366, 130 336 C 128 316, 132 304, 138 298 Z',
    },
    {
      id: 'american_waterfront',
      label: 'アメリカンウォーターフロント',
      labelPos: { x: 168, y: 528 },
      fill: '#f9e2dc',
      stroke: '#e3a293',
      path: 'M 140 392 C 178 382, 228 394, 250 434 C 272 478, 298 532, 294 578 C 254 594, 174 584, 140 550 C 122 528, 138 486, 154 456 C 138 432, 130 406, 140 392 Z',
    },
    {
      id: 'mediterranean_harbor',
      label: 'メディテレーニアンハーバー',
      labelPos: { x: 386, y: 478 },
      fill: '#f7ebd9',
      stroke: '#d8b78b',
      path: 'M 256 428 C 296 396, 386 386, 420 416 C 444 456, 438 532, 404 568 C 354 582, 294 574, 266 544 C 248 510, 244 452, 256 428 Z',
    },
    {
      id: 'entrance',
      label: 'エントランス',
      labelPos: { x: 348, y: 634 },
      fill: '#e8edf3',
      stroke: '#b3c0d1',
      path: 'M 294 580 C 324 572, 378 572, 404 588 C 416 606, 412 636, 382 642 L 296 640 C 276 634, 276 594, 294 580 Z',
    },
  ],

  waters: [
    // メディテレーニアンハーバー中央水域＋ヴェネツィア運河
    'M 278 446 C 300 422, 344 430, 350 462 C 356 492, 332 518, 298 510 C 274 504, 266 472, 278 446 Z',
    'M 308 504 C 318 518, 326 534, 316 544 C 306 546, 296 530, 296 508 Z',
    // ミステリアスアイランド・カルデラ水辺
    'M 284 374 C 302 368, 318 380, 314 398 C 304 410, 284 406, 278 390 Z',
    // ロストリバー川筋
    'M 218 262 C 246 250, 288 252, 314 276 C 302 288, 260 284, 224 276 Z',
    // ファンタジースプリングス泉
    'M 340 82 C 356 74, 372 94, 368 116 C 354 128, 336 114, 340 82 Z',
  ],

  bridges: [
    { x1: 274, y1: 478, x2: 262, y2: 458 }, // ポンテ・ヴェッキオ
    { x1: 256, y1: 252, x2: 274, y2: 274 }, // ロストリバー橋
    { x1: 300, y1: 522, x2: 318, y2: 516 }, // ゴンドラ運河橋
  ],

  trees: [
    [296, 62, 7], [312, 48, 8], [434, 58, 8], [448, 88, 7], [446, 152, 8],
    [438, 186, 7], [220, 206, 7], [234, 186, 8], [320, 184, 7], [216, 250, 7],
    [432, 212, 7], [440, 278, 7], [386, 304, 6], [148, 294, 7], [142, 356, 7],
    [232, 396, 6], [308, 338, 6], [404, 392, 8], [418, 424, 7], [422, 514, 8],
    [402, 558, 7], [384, 594, 7], [292, 598, 6], [262, 578, 6], [148, 542, 7],
    [232, 422, 6], [248, 440, 6], [340, 146, 6], [314, 128, 6],
  ],

  landmarks: {
    aquasphere: { x: 332, y: 606 },
    volcano: { x: 268, y: 400 },
    ss_columbia: { x: 152, y: 468 },
    tot_hotel: { x: 215, y: 556 },
    triton_castle: { x: 334, y: 298 },
    arabian_dome: { x: 392, y: 254 },
    mayan_temple: { x: 244, y: 204 },
    arendelle_castle: { x: 406, y: 48 },
  },
};
