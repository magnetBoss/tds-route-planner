/**
 * TDR Waits (tdr-waits.com) の公開統計・実績ベースメタデータおよびコピペパーサー
 * ※ サイトへの自動スクレイピングは行わず、参照統計とユーザー手動貼り付けの解析のみを担当
 */
import { timeToMin } from './storage.js';

export const TDR_WAITS_URLS = {
  attractions: 'https://tdr-waits.com/attractions?park=tds',
  restaurants: 'https://tdr-waits.com/restaurants?park=tds',
  dpa: 'https://tdr-waits.com/dpa',
  frozenDpa: 'https://tdr-waits.com/frozen-dpa',
};

export const TDR_ATTRACTION_STATS = {
  frozen_journey: {
    indoor: true,
    dpaAvgSellout: '09:38',
    dpaResaleRate: 93,
    dpaResaleNote: '直近30日の93%で再販実績あり（11〜18時台・中央値15:05頃）',
    calibrationWeight: 2.0,
    aliases: ['アナとエルサのフローズンジャーニー', 'アナ雪', 'フローズンジャーニー'],
  },
  rapunzel_lantern: {
    indoor: true,
    dpaAvgSellout: '19:08',
    calibrationWeight: 1.5,
    aliases: ['ラプンツェルのランタンフェスティバル', 'ラプンツェル'],
  },
  peter_pan: {
    indoor: true,
    dpaAvgSellout: '19:38',
    calibrationWeight: 1.5,
    aliases: ['ピーターパンのネバーランドアドベンチャー', 'ピーターパン'],
  },
  tinkerbell_buggy: {
    indoor: false,
    dpaAvgSellout: null,
    calibrationWeight: 0.9,
    aliases: ['フェアリー・ティンカーベルのビジーバギー', 'ティンカーベル', 'ビジーバギー'],
  },
  soaring: {
    indoor: true,
    dpaAvgSellout: '11:04',
    calibrationWeight: 2.0,
    aliases: ['ソアリン：ファンタスティック・フライト', 'ソアリン'],
  },
  venetian_gondolas: {
    indoor: false,
    dpaAvgSellout: null,
    calibrationWeight: 0.7,
    aliases: ['ヴェネツィアン・ゴンドラ', 'ゴンドラ'],
  },
  toy_story_mania: {
    indoor: true,
    dpaAvgSellout: '14:07',
    calibrationWeight: 1.8,
    aliases: ['トイ・ストーリー・マニア！', 'トイストーリーマニア', 'トイマニ'],
  },
  tower_of_terror: {
    indoor: true,
    dpaAvgSellout: '15:24',
    calibrationWeight: 1.6,
    aliases: ['タワー・オブ・テラー', 'タワテラ'],
  },
  turtle_talk: {
    indoor: true,
    dpaAvgSellout: null,
    calibrationWeight: 0.8,
    aliases: ['タートル・トーク', 'タートルトーク'],
  },
  nemo_searider: {
    indoor: true,
    dpaAvgSellout: null,
    calibrationWeight: 0.9,
    aliases: ['ニモ＆フレンズ・シーライダー', 'シーライダー', 'ニモ'],
  },
  indiana_jones: {
    indoor: true,
    dpaAvgSellout: '11:44',
    calibrationWeight: 1.8,
    aliases: [
      'インディ・ジョーンズ・アドベンチャー：クリスタルスカルの魔宮',
      'インディ・ジョーンズ・アドベンチャー',
      'インディ・ジョーンズ',
      'インディ',
    ],
  },
  raging_spirits: {
    indoor: false,
    dpaAvgSellout: '19:43',
    calibrationWeight: 1.4,
    aliases: ['レイジングスピリッツ', 'レイジング'],
  },
  sindbad: {
    indoor: true,
    dpaAvgSellout: null,
    calibrationWeight: 0.7,
    aliases: ['シンドバッド・ストーリーブック・ヴォヤッジ', 'シンドバッド'],
  },
  magic_lamp_theater: {
    indoor: true,
    dpaAvgSellout: null,
    calibrationWeight: 0.8,
    aliases: ['マジックランプシアター', 'マジックランプ'],
  },
  jasmine_carpets: {
    indoor: false,
    dpaAvgSellout: null,
    calibrationWeight: 0.8,
    aliases: ['ジャスミンのフライングカーペット', 'ジャスミン'],
  },
  flounder_coaster: {
    indoor: false,
    dpaAvgSellout: null,
    calibrationWeight: 0.8,
    aliases: ['フランダーのフライングフィッシュコースター', 'フランダー'],
  },
  scuttle_scooters: {
    indoor: false,
    dpaAvgSellout: null,
    calibrationWeight: 0.7,
    aliases: ['スカットルのスクーター', 'スカットル'],
  },
  journey_to_center: {
    indoor: true,
    dpaAvgSellout: '15:01',
    calibrationWeight: 1.8,
    aliases: ['センター・オブ・ジ・アース', 'センターオブジアース', 'センター'],
  },
  '20000_leagues': {
    indoor: true,
    dpaAvgSellout: null,
    calibrationWeight: 0.9,
    aliases: ['海底2万マイル', '海底２万マイル'],
  },
};

/**
 * アトラクションIDに対応する実績統計メタデータを返す
 * @param {string} attrId
 */
export function getAttractionStats(attrId) {
  return (
    TDR_ATTRACTION_STATS[attrId] || {
      indoor: true,
      dpaAvgSellout: null,
      dpaResaleRate: 0,
      dpaResaleNote: '',
      calibrationWeight: 1.0,
      aliases: [],
    }
  );
}

/**
 * 混雑補正係数に基づいてDPAの完売予測時刻（深夜0時からの経過分）を算出する
 * @param {string} attrId
 * @param {number} effectiveCrowdFactor
 * @returns {number|null}
 */
export function predictDpaSelloutMin(attrId, effectiveCrowdFactor = 1.0) {
  const stats = getAttractionStats(attrId);
  if (!stats.dpaAvgSellout) return null;

  const baseSelloutMin = timeToMin(stats.dpaAvgSellout, 720);
  const offsetFromOpen = Math.max(15, baseSelloutMin - 540);
  const safeFactor = Math.max(0.65, Math.min(1.5, Number(effectiveCrowdFactor) || 1.0));

  return Math.round(Math.max(550, Math.min(1230, 540 + offsetFromOpen / safeFactor)));
}

/**
 * 文字列比較用の正規化（全角半角・空白・記号のゆらぎを吸収）
 * @param {string} str
 * @returns {string}
 */
export function normalizeText(str) {
  return String(str ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s・:：!！\-‐‑–—―「」『』（）()&＆]/g, '');
}

/**
 * アトラクション＆レストラン名・別名・IDからの照合テーブルを構築する（長いキー優先）
 */
function buildFacilityLookup(attractions, restaurants = []) {
  const entries = [];
  for (const attr of attractions) {
    const stats = getAttractionStats(attr.id);
    const keys = [attr.name, attr.id, ...(stats.aliases || [])];
    for (const key of keys) {
      const norm = normalizeText(key);
      if (norm) {
        entries.push({ norm, kind: 'attraction', item: attr });
      }
    }
  }
  for (const rest of restaurants) {
    const keys = [rest.name, rest.id, rest.shortLabel, ...(rest.aliases || [])];
    for (const key of keys) {
      const norm = normalizeText(key);
      if (norm) {
        entries.push({ norm, kind: 'restaurant', item: rest });
      }
    }
  }
  entries.sort((a, b) => b.norm.length - a.norm.length);
  return entries;
}

/**
 * 1行内から待ち時間・運営状況・DPA状況を解析する
 */
function parseLineDetails(line, facility, kind, waitCaptured) {
  const result = {
    wait: null,
    status: null,
    dpaStatus: null,
  };

  const trimmed = line.trim();
  if (!trimmed) return result;

  if (/一時運営中止|一時休止|システム調整|シス調|準備中/.test(trimmed)) {
    result.status = kind === 'restaurant' ? 'closed' : 'suspended';
  } else if (/案内終了|運営終了|^終了$/.test(trimmed)) {
    result.status = 'closed';
  } else if (/^運営中$|^営業中$/.test(trimmed)) {
    result.status = 'open';
  }

  if (kind === 'attraction' && facility.dpa_available) {
    if (/DPA\s*(販売終了|完売)/i.test(trimmed)) {
      result.dpaStatus = 'sold_out';
    } else if (/DPA\s*販売中/i.test(trimmed)) {
      result.dpaStatus = 'available';
    }
  }

  // +/- 差分表記（例: +24分, -23分）、完売予測、過去平均は待ち時間として拾わない
  if (
    !waitCaptured &&
    !/^[+-]/.test(trimmed) &&
    !/完売予測|平均|過去30日/.test(trimmed)
  ) {
    const m =
      trimmed.match(/^(\d{1,3})$/) ||
      trimmed.match(/^(\d{1,3})\s*分(?:\s|$)/) ||
      trimmed.match(/(?:^|\s)(\d{1,3})\s*分?(?:\s|$)/);
    if (m) {
      const val = Number(m[1]);
      if (Number.isFinite(val) && val >= 0 && val <= 360) {
        result.wait = Math.round(val);
      }
    }
  }

  return result;
}

/**
 * JSON形式または TDR Waits のコピペテキストを解析し、一括更新データを返す
 * @param {string} rawText
 * @param {Array<object>} attractions
 * @param {Array<object>} [restaurants=[]]
 */
export function parseBulkLiveInput(rawText, attractions, restaurants = []) {
  const trimmed = String(rawText ?? '').trim();
  if (!trimmed) {
    return { ok: false, error: 'テキストまたはJSONを入力してください' };
  }

  const validAttrsById = new Map(attractions.map((a) => [a.id, a]));
  const validRestsById = new Map(restaurants.map((r) => [r.id, r]));
  const waitOverrides = {};
  const statusOverrides = {};
  const dpaStatusOverrides = {};
  const restaurantWaitOverrides = {};
  const restaurantStatusOverrides = {};

  // 1. JSON入力として解析を試行
  if (trimmed.startsWith('{')) {
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return { ok: false, error: 'JSONの構文が正しくありません' };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: 'オブジェクト形式 {"id": 分} で入力してください' };
    }

    for (const [id, val] of Object.entries(parsed)) {
      const attr = validAttrsById.get(id);
      const rest = validRestsById.get(id);
      if (!attr && !rest) continue;

      if (typeof val === 'number' || (typeof val === 'string' && val.trim() !== '')) {
        const num = Number(val);
        if (Number.isFinite(num) && num >= 0 && num <= 600) {
          if (attr) waitOverrides[id] = Math.round(num);
          else if (rest) restaurantWaitOverrides[id] = Math.round(num);
        }
      } else if (val && typeof val === 'object') {
        if (val.wait !== undefined && val.wait !== null && val.wait !== '') {
          const num = Number(val.wait);
          if (Number.isFinite(num) && num >= 0 && num <= 600) {
            if (attr) waitOverrides[id] = Math.round(num);
            else if (rest) restaurantWaitOverrides[id] = Math.round(num);
          }
        }
        if (attr && ['open', 'suspended', 'closed'].includes(val.status)) {
          statusOverrides[id] = val.status;
        }
        if (rest && ['open', 'closed'].includes(val.status)) {
          restaurantStatusOverrides[id] = val.status;
        }
        if (attr?.dpa_available && ['available', 'sold_out'].includes(val.dpa)) {
          dpaStatusOverrides[id] = val.dpa;
        }
      }
    }

    const waitCount = Object.keys(waitOverrides).length;
    const statusCount = Object.keys(statusOverrides).length;
    const dpaCount = Object.keys(dpaStatusOverrides).length;
    const restWaitCount = Object.keys(restaurantWaitOverrides).length;
    const restStatusCount = Object.keys(restaurantStatusOverrides).length;

    if (waitCount + statusCount + dpaCount + restWaitCount + restStatusCount === 0) {
      return { ok: false, error: '有効な施設IDと値が見つかりませんでした' };
    }

    return {
      ok: true,
      format: 'json',
      waitOverrides,
      statusOverrides,
      dpaStatusOverrides,
      restaurantWaitOverrides,
      restaurantStatusOverrides,
      waitCount,
      statusCount,
      dpaCount,
      restWaitCount,
      restStatusCount,
    };
  }

  // 2. TDR Waits コピペ / 簡易テキスト形式の解析（アトラクション＋レストラン対応）
  const lookup = buildFacilityLookup(attractions, restaurants);
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let currentEntry = null;
  let waitCaptured = false;

  for (const line of lines) {
    if (line.startsWith('最終更新')) {
      currentEntry = null;
      waitCaptured = false;
      continue;
    }

    const normLine = normalizeText(line);
    let matchedEntry = lookup.find((e) => normLine === e.norm);
    let remainder = '';

    if (!matchedEntry) {
      const prefixEntry = lookup.find(
        (e) =>
          e.norm.length >= 3 &&
          normLine.startsWith(e.norm) &&
          !/^(dpa|pro|today|past)/i.test(line)
      );
      if (prefixEntry) {
        matchedEntry = prefixEntry;
        const splitIdx = line.search(/\s+\d|\s+(?:シス調|休止|中止|終了|運営中|営業中|DPA)/i);
        if (splitIdx > 0) {
          remainder = line.slice(splitIdx).trim();
        }
      }
    }

    if (matchedEntry) {
      currentEntry = matchedEntry;
      waitCaptured = false;
      if (remainder) {
        const details = parseLineDetails(remainder, currentEntry.item, currentEntry.kind, waitCaptured);
        if (details.wait !== null) {
          if (currentEntry.kind === 'attraction') waitOverrides[currentEntry.item.id] = details.wait;
          else restaurantWaitOverrides[currentEntry.item.id] = details.wait;
          waitCaptured = true;
        }
        if (details.status) {
          if (currentEntry.kind === 'attraction') statusOverrides[currentEntry.item.id] = details.status;
          else restaurantStatusOverrides[currentEntry.item.id] = details.status;
        }
        if (details.dpaStatus && currentEntry.kind === 'attraction') {
          dpaStatusOverrides[currentEntry.item.id] = details.dpaStatus;
        }
      }
      continue;
    }

    if (
      /^(アリエルの|キャラバンカルーセル|ジャンピン|ビッグシティ|フォートレス|ブローフィッシュ|マーメイドラグーンシアター|ワールプール|ディズニーシー・|ポップコーン|アイスクリーム|オチェーアノ|ベッラヴィスタ|シルクロード)/.test(
        line
      )
    ) {
      currentEntry = null;
      waitCaptured = false;
      continue;
    }

    if (!currentEntry) continue;

    const details = parseLineDetails(line, currentEntry.item, currentEntry.kind, waitCaptured);
    if (details.wait !== null) {
      if (currentEntry.kind === 'attraction') waitOverrides[currentEntry.item.id] = details.wait;
      else restaurantWaitOverrides[currentEntry.item.id] = details.wait;
      waitCaptured = true;
    }
    if (details.status) {
      if (currentEntry.kind === 'attraction') statusOverrides[currentEntry.item.id] = details.status;
      else restaurantStatusOverrides[currentEntry.item.id] = details.status;
    }
    if (details.dpaStatus && currentEntry.kind === 'attraction') {
      dpaStatusOverrides[currentEntry.item.id] = details.dpaStatus;
    }
  }

  const waitCount = Object.keys(waitOverrides).length;
  const statusCount = Object.keys(statusOverrides).length;
  const dpaCount = Object.keys(dpaStatusOverrides).length;
  const restWaitCount = Object.keys(restaurantWaitOverrides).length;
  const restStatusCount = Object.keys(restaurantStatusOverrides).length;

  if (waitCount + statusCount + dpaCount + restWaitCount + restStatusCount === 0) {
    return {
      ok: false,
      error: '反映できる施設情報が見つかりませんでした（TDR Waitsの画面テキストまたはJSONを貼り付けてください）',
    };
  }

  return {
    ok: true,
    format: 'text',
    waitOverrides,
    statusOverrides,
    dpaStatusOverrides,
    restaurantWaitOverrides,
    restaurantStatusOverrides,
    waitCount,
    statusCount,
    dpaCount,
    restWaitCount,
    restStatusCount,
  };
}
