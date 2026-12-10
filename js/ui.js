/**
 * 4タブUIのレンダリングとユーザー操作ハンドリング
 */
import { timeToMin, minToTime, getNowHHMM } from './storage.js';
import { getWaitInfo, calcPreciseTravel } from './optimizer.js';
import { TDR_WAITS_URLS, getAttractionStats, predictDpaSelloutMin } from './tdrStats.js';
import {
  RESTAURANTS,
  getRestaurantById,
  getRestaurantWaitInfo,
  isRestPlanToken,
  extractRestId,
  toRestPlanToken,
  getDefaultRestOrderMode,
} from './restaurants.js';
import {
  VIEWBOX,
  MAP_DECOR,
  ATTRACTION_COORDS,
  RESTAURANT_COORDS,
  AREA_CENTERS,
  WALKWAY_EDGES,
  JUNCTION_NODES,
  latLngToMapXY,
  mapXYToLatLng,
  isInsidePark,
  haversineMeters,
  getNearestArea,
  getLocationLabel,
  getRouteMidpoint,
} from './parkMap.js';

const ORDER_MODE_LABELS = {
  standby: '店頭並び',
  mobile_order: 'モバイルオーダー',
  priority_seating: 'PS予約済',
};

const CATEGORY_LABELS = {
  restaurant: 'レストラン',
  show: 'ショー・パレード',
  break: '休憩',
  other: 'その他',
};

const PRIORITY_LABELS = {
  must: '必須',
  want: '行けたら',
  skip: '不要',
};

/**
 * HTML特殊文字をエスケープする
 * @param {unknown} value
 * @returns {string}
 */
export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * 数値を日本円表示に整形する
 * @param {number} yen
 * @returns {string}
 */
function formatYen(yen) {
  return `¥${Number(yen || 0).toLocaleString('ja-JP')}`;
}

/**
 * UIコントローラーを生成する
 */
export function createUI({ attractionsData, distancesData, actions }) {
  const attractions = attractionsData.attractions || [];
  const attractionsById = new Map(attractions.map((a) => [a.id, a]));
  const areaNames = distancesData.area_names || {};
  const areaOrder = Object.keys(areaNames);

  const els = {
    modeToggleBtn: document.getElementById('btn-mode-toggle'),
    modePillLabel: document.getElementById('mode-pill-label'),
    headerVisitInfo: document.getElementById('header-visit-info'),
    headerStatusStrip: document.getElementById('header-status-strip'),
    loadError: document.getElementById('load-error'),
    panels: {
      recommend: document.getElementById('panel-recommend'),
      map: document.getElementById('panel-map'),
      timeline: document.getElementById('panel-timeline'),
      live: document.getElementById('panel-live'),
      settings: document.getElementById('panel-settings'),
    },
    navButtons: Array.from(document.querySelectorAll('.nav-item[data-tab]')),
    dialog: document.getElementById('confirm-dialog'),
    dialogTitle: document.getElementById('dialog-title'),
    dialogMessage: document.getElementById('dialog-message'),
    dialogCancel: document.getElementById('dialog-cancel'),
    dialogConfirm: document.getElementById('dialog-confirm'),
    toast: document.getElementById('toast'),
  };

  let activeTab = 'recommend';
  let liveFilter = 'all'; // 'all' | 'must' | 'remaining'
  let liveRestFilter = 'popular'; // 'popular' | 'all'
  let settingsAttrQuery = '';
  let liveAttrQuery = '';
  let liveRestQuery = '';
  let bulkImportDraft = '';
  let mapRouteMode = 'selected'; // 'selected' | 'timeline'
  let mapTapMode = 'dest'; // 'dest' | 'origin'
  let selectedMapAttrId = null;
  let selectedMapRestId = null;
  const MIN_MAP_ZOOM = 1.0;
  const MAX_MAP_ZOOM = 3.0;
  let mapZoom = 1.0;
  let showAllMapLabels = false;
  let showMapRestaurants = true;
  let gpsStatusMsg = '';
  let lastState = null;
  let lastResult = null;
  let dragPan = null;
  let pinchState = null;
  let pinchSuppressTimer = null;
  let suppressNextMapClick = false;
  let toastTimer = null;
  let pendingDialogConfirm = null;

  function showToast(message) {
    if (!els.toast) return;
    els.toast.textContent = message;
    els.toast.classList.add('is-visible');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.classList.remove('is-visible');
    }, 2400);
  }

  function openConfirmDialog({ title, message, confirmLabel, onConfirm }) {
    els.dialogTitle.textContent = title;
    els.dialogMessage.textContent = message;
    els.dialogConfirm.textContent = confirmLabel || '実行する';
    pendingDialogConfirm = onConfirm;
    if (typeof els.dialog.showModal === 'function') {
      els.dialog.showModal();
    } else if (window.confirm(message)) {
      onConfirm();
    }
  }

  els.dialogCancel?.addEventListener('click', () => {
    pendingDialogConfirm = null;
    els.dialog.close();
  });

  els.dialogConfirm?.addEventListener('click', () => {
    const fn = pendingDialogConfirm;
    pendingDialogConfirm = null;
    els.dialog.close();
    if (typeof fn === 'function') fn();
  });

  function switchTab(tabName) {
    if (!els.panels[tabName]) return;
    activeTab = tabName;

    for (const btn of els.navButtons) {
      const isTarget = btn.dataset.tab === tabName;
      btn.classList.toggle('is-active', isTarget);
      btn.setAttribute('aria-selected', String(isTarget));
    }

    for (const [name, panel] of Object.entries(els.panels)) {
      panel.hidden = name !== tabName;
    }

    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  for (const btn of els.navButtons) {
    btn.addEventListener('click', () => {
      switchTab(btn.dataset.tab);
    });
  }

  els.modeToggleBtn?.addEventListener('click', () => {
    actions.toggleLiveMode();
  });

  function renderHeader(state, result) {
    const isLive = Boolean(state.live.active);
    els.modeToggleBtn.classList.toggle('is-live', isLive);
    els.modeToggleBtn.setAttribute('aria-pressed', String(isLive));
    els.modePillLabel.textContent = isLive ? '当日モード ON' : '事前計画';

    const dateLabel = state.settings.visitDate ? `${state.settings.visitDate} ・ ` : '';
    const crowdLabel =
      state.settings.crowdMultiplier === 0.7
        ? '平日(0.7x)'
        : state.settings.crowdMultiplier === 1.3
          ? '繁忙期(1.3x)'
          : '通常休日(1.0x)';
    const weatherLabel = state.settings.weather === 'rain' ? ' ・ ☔雨天補正' : '';
    els.headerVisitInfo.textContent = `${dateLabel}${crowdLabel}${weatherLabel} / 閉園 ${state.settings.parkCloseTime}`;

    const areaLabel =
      isLive && state.live.currentPos?.label
        ? state.live.currentPos.label
        : areaNames[result.startArea] || result.startArea;
    const dpaLabel = !isLive
      ? `DPA予算 ${formatYen(state.settings.dpaBudgetYen)}`
      : result.dpaStatus.canBuyNow
        ? '次回DPA: 今すぐ購入可'
        : result.dpaStatus.remainingCount === 0
          ? 'DPA上限到達'
          : `次回DPA: ${minToTime(result.dpaStatus.nextAvailableMin)}〜`;

    const calibChip = result.calibration?.active
      ? `<span class="status-chip">実測補正: <strong>×${result.calibration.factor.toFixed(2)}</strong></span>`
      : '';

    els.headerStatusStrip.innerHTML = `
      <span class="status-chip">${isLive ? '現在時刻' : '開始'}: <strong>${escapeHtml(minToTime(result.startMin))}</strong></span>
      <span class="status-chip">現在地: <strong>${escapeHtml(areaLabel)}</strong></span>
      <span class="status-chip"><strong>${escapeHtml(dpaLabel)}</strong></span>
      ${calibChip}
    `;
  }

  function renderTravelSummary(travel) {
    if (!travel || travel.totalMin === 0) return '現在地すぐ';
    return `徒歩${travel.walkMin}分`;
  }

  function renderRecommend(state, result) {
    const s = result.summary;
    const isLive = result.mode === 'live';

    const kpiHtml = `
      <div class="kpi-grid">
        <div class="kpi-box">
          <div class="kpi-label">残り移動時間</div>
          <div class="kpi-value">${s.totalTravelMin}分</div>
          <div class="kpi-sub">すべて徒歩移動</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-label">残り合計待ち時間</div>
          <div class="kpi-value">${s.totalWaitMin}分</div>
          <div class="kpi-sub">予定 ${s.plannedRidesCount}施設</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-label">DPA合計見込み</div>
          <div class="kpi-value">${formatYen(s.totalDpaCost)}</div>
          <div class="kpi-sub">取得済${s.acquiredDpaCount}枚 + 提案${s.proposedDpaCount}枚</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-label">必須アトラクション</div>
          <div class="kpi-value">${s.mustAchievable} / ${s.mustTotal}</div>
          <div class="kpi-sub">${isLive ? `体験済 ${s.mustCompleted} / ` : ''}達成見込み</div>
        </div>
      </div>
    `;

    let emptySelectedHtml = '';
    if (s.selectedCount === 0) {
      emptySelectedHtml = `
        <div class="card">
          <h2 class="card-title">行きたいアトラクションが未選択です</h2>
          <p class="muted">すべて「不要」になっています。設定タブから乗たいアトラクションを選んでください。</p>
          <button type="button" class="btn btn-primary btn-block" data-action="go-picker">
            アトラクションを選ぶ
          </button>
        </div>
      `;
    }

    let urgentHtml = '';
    if (result.urgentDpa) {
      const u = result.urgentDpa;
      urgentHtml = `
        <div class="card urgent-card">
          <span class="urgent-badge">${u.isActiveNow ? '利用時間中です' : 'まもなくDPA利用時間'}</span>
          <h2 class="card-title">${escapeHtml(u.attraction.name)}</h2>
          <p class="muted" style="margin:0 0 8px;">
            利用枠: <strong>${escapeHtml(u.dpaRecord.startTime)}〜${escapeHtml(u.dpaRecord.endTime)}</strong>
            ／ ${escapeHtml(renderTravelSummary(u.travel))}
          </p>
          <div class="rec-actions">
            <button type="button" class="btn btn-sm btn-success" data-action="mark-dpa-used" data-dpa-id="${escapeHtml(u.dpaRecord.id)}">
              利用済みにする
            </button>
          </div>
        </div>
      `;
    }

    let proTipHtml = '';
    if (result.proTip) {
      const pt = result.proTip;
      proTipHtml = `
        <div class="card protip-card">
          <div class="protip-badge">💡 PRO-TIP（今が狙い目）</div>
          <div class="protip-text">
            <strong>${escapeHtml(pt.attraction.name)}</strong> が現在 <strong>${pt.actualWait}分</strong>（通常予測 ${pt.expectedWait}分より <strong>${pt.waitDiff}分空き</strong>）です！
          </div>
        </div>
      `;
    }

    let calibrationHtml = '';
    if (result.calibration?.active) {
      const c = result.calibration;
      const diffSign = c.avgDiffMin > 0 ? `+${c.avgDiffMin}` : `${c.avgDiffMin}`;
      calibrationHtml = `
        <div class="calibration-bar">
          <span>📊 実測キャリブレーション稼働中（${c.sampleCount}施設の実測値から自動補正）</span>
          <strong>×${c.factor.toFixed(2)}（平均 ${diffSign}分）</strong>
        </div>
      `;
    }

    let dpaAlertsHtml = '';
    if (result.dpaAlerts && result.dpaAlerts.length > 0) {
      dpaAlertsHtml = `
        <div class="card dpa-alert-card">
          <h2 class="card-title" style="margin-bottom:6px;">⚡ DPA完売予測・再販アラート</h2>
          <div class="dpa-alert-list">
            ${result.dpaAlerts
              .map((al) => {
                if (al.status === 'sold_out') {
                  return `
                    <div class="dpa-alert-item">
                      <div>
                        <strong>${escapeHtml(al.attraction.name)}</strong>
                        <span class="badge badge-must">完売 / 売切圏</span>
                      </div>
                      <div class="muted">${escapeHtml(al.resaleNote)}</div>
                    </div>
                  `;
                }
                return `
                  <div class="dpa-alert-item">
                    <div>
                      <strong>${escapeHtml(al.attraction.name)}</strong>
                      <span class="badge badge-dpa">あと約${al.minsLeft}分で完売予測</span>
                    </div>
                    <div class="muted">
                      本日の予測完売: ${minToTime(al.predictedSelloutMin)}頃（過去30日平均 ${escapeHtml(al.avgSellout)}）
                    </div>
                  </div>
                `;
              })
              .join('')}
          </div>
        </div>
      `;
    }

    let immediateDpaHtml = '';
    if (result.immediateDpaProposal) {
      const p = result.immediateDpaProposal;
      immediateDpaHtml = `
        <div class="card dpa-buy-now-card">
          <div class="urgent-badge" style="background:#0f2942;">💳 今すぐDPA購入推奨</div>
          <h2 class="card-title" style="margin-bottom:4px;">${escapeHtml(p.attraction.name)}</h2>
          <p class="muted" style="margin:0 0 8px;">
            目安枠 <strong>${minToTime(p.windowStartMin)}〜${minToTime(p.windowEndMin)}</strong> ・
            ${formatYen(p.price)} で <strong>約${p.savedMin}分短縮</strong>
            ${p.predictedSelloutMin ? `（予測完売 ${minToTime(p.predictedSelloutMin)}頃）` : ''}
          </p>
          <div class="rec-actions">
            <button
              type="button"
              class="btn btn-sm btn-primary"
              data-action="register-proposed-dpa"
              data-attr-id="${escapeHtml(p.attraction.id)}"
              data-start="${escapeHtml(minToTime(p.windowStartMin))}"
              data-end="${escapeHtml(minToTime(p.windowEndMin))}"
              data-price="${p.price}"
            >
              このDPAを取得済として登録
            </button>
          </div>
        </div>
      `;
    }

    let suspendedWatchHtml = '';
    if (result.suspendedMusts && result.suspendedMusts.length > 0) {
      suspendedWatchHtml = `
        <div class="card suspended-watch-card">
          <div style="font-size:0.8rem; font-weight:800; color:#92400e; margin-bottom:6px;">
            🔔 シス調ウォッチ（必須施設が一時休止中）
          </div>
          <div class="item-list" style="margin-top:0;">
            ${result.suspendedMusts
              .map(
                (a) => `
                  <div class="list-item" style="background:#ffffff;">
                    <div class="list-item-main">
                      <div class="list-item-title">${escapeHtml(a.name)}</div>
                      <div class="list-item-sub">再開直後は待ち時間が短く狙い目になります</div>
                    </div>
                    <button type="button" class="btn btn-sm btn-teal" data-action="reopen-suspended" data-attr-id="${escapeHtml(a.id)}">
                      再開した
                    </button>
                  </div>
                `
              )
              .join('')}
          </div>
        </div>
      `;
    }

    let coachHtml = '';
    if (result.waitSavingTips && result.waitSavingTips.length > 0) {
      coachHtml = `
        <div class="card coach-card">
          <h2 class="card-title" style="margin-bottom:6px;">⏱ 待ち時間削減コーチ</h2>
          <div class="dpa-alert-list">
            ${result.waitSavingTips
              .map(
                (tip) => `
                  <div class="dpa-alert-item">
                    <div style="font-weight:700; font-size:0.84rem;">${escapeHtml(tip.title)}</div>
                    <div class="muted" style="margin:2px 0 6px;">${escapeHtml(tip.description)}</div>
                    ${
                      tip.actionType === 'enable_sr'
                        ? `<button type="button" class="btn btn-sm btn-teal" data-action="coach-enable-sr">${escapeHtml(tip.actionLabel)}</button>`
                        : tip.actionType === 'expand_dpa_one'
                          ? `<button type="button" class="btn btn-sm btn-primary" data-action="coach-expand-dpa" data-budget="${tip.addedBudget || 2500}">${escapeHtml(tip.actionLabel)}</button>`
                          : tip.actionType === 'switch_meal_mo'
                            ? `<button type="button" class="btn btn-sm btn-teal" data-action="coach-switch-meal-mo" data-event-id="${escapeHtml(tip.eventId)}">${escapeHtml(tip.actionLabel)}</button>`
                            : ''
                    }
                  </div>
                `
              )
              .join('')}
          </div>
        </div>
      `;
    }

    let planNextHtml = '';
    if (result.planStatus?.planMode === 'planned' && result.planStatus.remainingPlanned.length > 0) {
      const rem = result.planStatus.remainingPlanned;
      const swap = result.planStatus.swapSuggestion;
      const swapHtml = swap
        ? `
          <div class="plan-swap-box">
            <div style="font-weight:700; font-size:0.84rem; color:#9a3412;">🔄 混雑・距離による入替おすすめ</div>
            <div class="muted" style="margin:3px 0 6px; color:#7c2d12;">${escapeHtml(swap.reason)}</div>
            <button type="button" class="btn btn-sm btn-teal" data-action="promote-to-plan" data-attr-id="${escapeHtml(swap.recommended.attr.id)}">
              🔄 「${escapeHtml(swap.recommended.attr.name)}」を次へ入替
            </button>
          </div>
        `
        : '';

      const upcomingHtml = rem
        .slice(0, 3)
        .map((item) => {
          const isRest = item.kind === 'rest';
          const name = isRest ? item.restaurant.name : item.attr.name;
          const tok = escapeHtml(item.token);
          let stBadge = '';
          if (isRest) {
            const modeTag = ORDER_MODE_LABELS[item.orderMode] || '店頭並び';
            stBadge =
              item.status === 'closed'
                ? '<span class="badge badge-closed">案内終了</span>'
                : `<span class="badge badge-want">${escapeHtml(modeTag)} 約${item.waitInfo.effectiveWait}分</span>`;
          } else {
            stBadge = item.isDpaReserved
              ? '<span class="badge badge-dpa">⚡DPA確保</span>'
              : item.status === 'suspended'
                ? '<span class="badge badge-suspended">⚠シス調</span>'
                : item.status === 'closed'
                  ? '<span class="badge badge-closed">案内終了</span>'
                  : `<span class="badge badge-want">待ち ${item.waitInfo.effectiveWait}分</span>`;
          }
          const doneBtn = isLive
            ? isRest
              ? `<button type="button" class="btn btn-sm btn-success" data-action="complete-rest-here" data-rest-id="${escapeHtml(item.restaurant.id)}">食事済</button>`
              : `<button type="button" class="btn btn-sm btn-success" data-action="complete-here" data-attr-id="${escapeHtml(item.attr.id)}">体験済</button>`
            : '';
          return `
            <div class="list-item" style="background:#ffffff;">
              <div class="list-item-main">
                <div class="list-item-title">
                  <span class="badge badge-plan">#${item.planOrderIndex}</span>
                  ${isRest ? '🍽 ' : '🎢 '}${escapeHtml(name)}
                </div>
                <div class="list-item-sub">
                  徒歩${item.travel.walkMin}分 ・ ${stBadge}
                </div>
              </div>
              ${doneBtn}
              ${
                rem.length > 1
                  ? `<button type="button" class="btn btn-sm btn-secondary" data-action="plan-defer-attr" data-attr-id="${tok}">後回し</button>`
                  : ''
              }
            </div>
          `;
        })
        .join('');

      planNextHtml = `
        <div class="card plan-next-card">
          <div class="section-heading" style="margin-top:0;">
            <span>📋 あなたの計画（次の予定）</span>
            <button type="button" class="btn btn-sm btn-secondary" data-action="go-timeline-plan">順番を編集</button>
          </div>
          ${swapHtml}
          <div class="nearby-list" style="margin-top:6px;">
            ${upcomingHtml}
          </div>
        </div>
      `;
    }

    let cardsHtml = '';
    if (s.selectedCount > 0 && result.top3.length === 0) {
      cardsHtml = `
        <div class="card">
          <h2 class="card-title">現在おすすめできるスタンバイ候補がありません</h2>
          <p class="muted" style="margin:0;">
            ${result.timeline.length > 0
              ? 'この後は固定予定またはDPA利用のスケジュールです。「タイムライン」タブをご確認ください。'
              : '退園時刻・ラインカット・運営状況を反映した結果、残りの候補がありません。'}
          </p>
        </div>
      `;
    } else {
      cardsHtml = result.top3
        .map((item, idx) => {
          const rank = idx + 1;
          const attr = item.attr;
          const areaLabel = areaNames[attr.area] || attr.area;
          const isBargain = item.waitInfo.isLiveOverride && item.waitInfo.waitDiff >= 10;

          return `
            <article class="card rec-card rank-${rank}">
              <div class="rec-header">
                <span class="rank-badge">${rank}</span>
                <div class="rec-title-wrap">
                  <h3 class="rec-name">${escapeHtml(attr.name)}</h3>
                  <div class="rec-area">
                    ${escapeHtml(areaLabel)} ・ 体験${attr.duration_min}分
                  </div>
                </div>
                <span class="badge ${item.priority === 'must' ? 'badge-must' : 'badge-want'}">
                  ${item.priority === 'must' ? '必須' : '行けたら'}
                </span>
                ${item.planOrderIndex ? `<span class="badge badge-plan">計画 #${item.planOrderIndex}</span>` : ''}
              </div>

              <div class="rec-metrics">
                <span class="metric-pill">
                  ${escapeHtml(renderTravelSummary(item.travel))}
                </span>
                <span class="metric-pill ${isBargain ? 'is-bargain' : 'is-wait'}">
                  待ち ${item.waitInfo.effectiveWait}分
                  ${item.waitInfo.isLiveOverride ? '（実測）' : '（予測）'}
                </span>
                ${item.waitInfo.isSingleRiderApplied ? '<span class="badge badge-sr">SR適用</span>' : ''}
              </div>

              <div class="reason-list">
                ${item.reasons.map((r) => `<span class="reason-tag">${escapeHtml(r)}</span>`).join('')}
              </div>

              <div class="rec-actions">
                ${
                  !(result.planStatus?.planMode === 'planned' && result.planStatus?.nextPlanned?.attr?.id === attr.id)
                    ? `<button type="button" class="btn btn-sm btn-secondary" data-action="promote-to-plan" data-attr-id="${escapeHtml(attr.id)}">📋 次の順番へ入替</button>`
                    : ''
                }
                ${
                  isLive
                    ? `
                      <button type="button" class="btn btn-sm btn-success" data-action="complete-here" data-attr-id="${escapeHtml(attr.id)}">
                        体験済み＆ここへ移動
                      </button>
                      <button type="button" class="btn btn-sm btn-secondary" data-action="move-area" data-area="${escapeHtml(attr.area)}">
                        現在地をここにする
                      </button>
                    `
                    : `
                      <button type="button" class="btn btn-sm btn-teal" data-action="start-live-here">
                        当日モードで記録を始める
                      </button>
                    `
                }
              </div>
            </article>
          `;
        })
        .join('');
    }

    const nearbyDiningHtml =
      result.nearbyRestaurants && result.nearbyRestaurants.length > 0
        ? `
          <div class="card dining-quick-card">
            <div class="section-heading" style="margin-top:0;">
              <span>🍽 いま近くで早く食べられるお店</span>
              <span class="muted">移動＋待ち順</span>
            </div>
            <div class="nearby-list" style="margin-top:4px;">
              ${result.nearbyRestaurants
                .map(({ restaurant, travel, standbyWait, bestWait, bestMode }) => {
                  const hasBookingSave = bestMode !== 'standby' && standbyWait > bestWait;
                  const modeTag =
                    bestMode === 'mobile_order' ? 'MO時' : bestMode === 'priority_seating' ? 'PS時' : '';
                  return `
                    <div class="list-item" style="background:#ffffff;">
                      <div class="list-item-main">
                        <div class="list-item-title">${escapeHtml(restaurant.name)}</div>
                        <div class="list-item-sub">
                          徒歩${travel.walkMin}分${travel.distanceM ? ` (${travel.distanceM}m)` : ''} ・
                          ${
                            hasBookingSave
                              ? `${modeTag} 約${bestWait}分（通常${standbyWait}分）`
                              : `待ち約${standbyWait}分`
                          }
                        </div>
                      </div>
                      <button type="button" class="btn btn-sm btn-secondary" data-action="focus-rest-map" data-rest-id="${escapeHtml(restaurant.id)}">
                        地図
                      </button>
                      <button type="button" class="btn btn-sm btn-secondary" data-action="add-rest-to-plan" data-rest-id="${escapeHtml(restaurant.id)}">
                        巡回順へ
                      </button>
                      <button type="button" class="btn btn-sm btn-teal" data-action="quick-add-rest" data-rest-id="${escapeHtml(restaurant.id)}">
                        予定へ
                      </button>
                    </div>
                  `;
                })
                .join('')}
            </div>
          </div>
        `
        : '';

    els.panels.recommend.innerHTML = `
      ${kpiHtml}
      ${emptySelectedHtml}
      ${urgentHtml}
      ${immediateDpaHtml}
      ${proTipHtml}
      ${suspendedWatchHtml}
      ${calibrationHtml}
      ${dpaAlertsHtml}
      ${planNextHtml}
      <div class="section-heading">
        <span>今すぐ行くべき候補 Top 3</span>
        <span class="muted">${isLive ? 'リアルタイム最適化' : '事前シミュレーション'}</span>
      </div>
      ${cardsHtml}
      ${nearbyDiningHtml}
      ${coachHtml}
    `;
  }

  function renderTimeline(state, result) {
    const s = result.summary;
    const tlPlanMode = result.planStatus?.planMode || 'auto';
    const tlPlannedIds = state.settings.plannedOrder || [];
    const tlBaseIds = state.settings.basePlannedOrder || [];
    const tlCanRestore = tlBaseIds.length > 0 && !sameIdOrder(tlBaseIds, tlPlannedIds);
    const tlSwap = result.planStatus?.swapSuggestion;

    const tlSwapHtml = tlSwap
      ? `
        <div class="plan-swap-box" style="margin-top:8px;">
          <div style="font-weight:700; font-size:0.84rem; color:#9a3412;">🔄 混雑・距離による入替おすすめ</div>
          <div class="muted" style="margin:3px 0 6px; color:#7c2d12;">${escapeHtml(tlSwap.reason)}</div>
          <button type="button" class="btn btn-sm btn-teal" data-action="promote-to-plan" data-attr-id="${escapeHtml(tlSwap.recommended.attr.id)}">
            🔄 「${escapeHtml(tlSwap.recommended.attr.name)}」を次へ入替
          </button>
        </div>
      `
      : '';

    const planControlHtml = `
      <div class="card">
        <div class="section-heading" style="margin-top:0;">
          <span>📋 回る順番・当日臨機応変入替</span>
          <span class="badge ${tlPlanMode === 'planned' ? 'badge-plan' : 'badge-want'}">
            ${tlPlanMode === 'planned' ? `指定順 (${tlPlannedIds.length}件)` : 'AIおまかせ順'}
          </span>
        </div>
        <div class="segmented segmented-2" role="group" aria-label="回る順番モード">
          <button type="button" class="seg-btn ${tlPlanMode === 'auto' ? 'is-active' : ''}" data-action="set-plan-mode" data-mode="auto">✨ おまかせ最適順</button>
          <button type="button" class="seg-btn ${tlPlanMode === 'planned' ? 'is-active is-want' : ''}" data-action="set-plan-mode" data-mode="planned">📋 事前設定順（入替可）</button>
        </div>
        <div class="plan-sort-row">
          <button type="button" class="btn btn-sm btn-secondary" data-action="plan-sort-distance">📍 現在地から近い順</button>
          <button type="button" class="btn btn-sm btn-secondary" data-action="plan-sort-wait">⏱ 空いている順</button>
          <button type="button" class="btn btn-sm btn-secondary" data-action="plan-sort-optimal">✨ AI最適順</button>
          <button type="button" class="btn btn-sm btn-secondary" data-action="open-map-timeline">🗺 マップで順路表示</button>
          ${tlCanRestore ? '<button type="button" class="btn btn-sm btn-teal" data-action="plan-restore-base">↩ 事前計画へ戻す</button>' : ''}
        </div>
        ${tlSwapHtml}
        <div class="combo-wrap" style="margin-top:8px;">
          <input
            type="search"
            id="tl-add-attr-input"
            class="input combo-input"
            placeholder="➕ アトラクション・食事のお店を名前で追加（例：アナ雪・ザンビ）"
            autocomplete="off"
            data-selected-label=""
            aria-label="順番に施設・食事を追加"
          />
          <button type="button" class="combo-clear-btn" data-action="clear-combo" data-input-id="tl-add-attr-input" aria-label="検索をクリア">✕</button>
          <div class="combo-menu" id="tl-add-attr-menu" hidden></div>
        </div>
      </div>
    `;
    const missedHtml =
      s.missedMusts.length > 0
        ? `
          <div class="card error-card">
            <h3 class="card-title" style="color:#991b1b;">必須アトラクション未達見込み (${s.missedMusts.length}件)</h3>
            <ul style="margin:0; padding-left:18px; font-size:0.82rem;">
              ${s.missedMusts
                .map((m) => `<li><strong>${escapeHtml(m.attraction.name)}</strong>：${escapeHtml(m.reason)}</li>`)
                .join('')}
            </ul>
          </div>
        `
        : '';

    const itemsHtml =
      result.timeline.length === 0
        ? `
          <div class="card">
            <p class="muted" style="margin:0;">表示できるスケジュールがありません。「設定」タブで入退園時刻や行きたいアトラクションを確認してください。</p>
          </div>
        `
        : result.timeline
            .map((item) => {
              const startStr = minToTime(item.startMin);
              const endStr = minToTime(item.endMin);

              if (item.kind === 'travel') {
                const fromName = areaNames[item.fromArea] || item.fromArea;
                const toName = areaNames[item.toArea] || item.toArea;
                return `
                  <div class="tl-item">
                    <div class="tl-time">${startStr}<span class="tl-time-end">〜${endStr}</span></div>
                    <div class="tl-body kind-travel">
                      <div class="tl-title">
                        🚶 徒歩移動 (${item.travel.walkMin}分)
                      </div>
                      <div class="tl-meta">
                        ${escapeHtml(fromName)} → ${escapeHtml(toName)}（${escapeHtml(item.toLabel)}へ）
                      </div>
                    </div>
                  </div>
                `;
              }

              if (item.kind === 'standby') {
                const areaLabel = areaNames[item.attraction.area] || item.attraction.area;
                const aid = escapeHtml(item.attraction.id);
                return `
                  <div class="tl-item">
                    <div class="tl-time">${startStr}<span class="tl-time-end">〜${endStr}</span></div>
                    <div class="tl-body">
                      <div class="tl-title">
                        🎢 ${escapeHtml(item.attraction.name)}
                        <span class="badge ${item.priority === 'must' ? 'badge-must' : 'badge-want'}">
                          ${item.priority === 'must' ? '必須' : '行けたら'}
                        </span>
                        ${item.planOrderIndex ? `<span class="badge badge-plan">計画 #${item.planOrderIndex}</span>` : ''}
                        ${item.waitInfo.isSingleRiderApplied ? '<span class="badge badge-sr">SR</span>' : ''}
                      </div>
                      <div class="tl-meta">
                        ${escapeHtml(areaLabel)} ・ 待ち ${item.waitMin}分${item.waitInfo.isLiveOverride ? '(実測)' : '(予測)'} ・ 体験 ${item.attraction.duration_min}分
                      </div>
                      <div class="tl-reorder-actions">
                        <button type="button" class="tl-mini-btn" data-action="tl-plan-move" data-attr-id="${aid}" data-dir="up" aria-label="1つ前へ">↑ 前へ</button>
                        <button type="button" class="tl-mini-btn" data-action="tl-plan-move" data-attr-id="${aid}" data-dir="down" aria-label="1つ後へ">↓ 後へ</button>
                        <button type="button" class="tl-mini-btn" data-action="tl-plan-move" data-attr-id="${aid}" data-dir="top">🔝 次へ</button>
                        <button type="button" class="tl-mini-btn is-danger" data-action="tl-plan-remove" data-attr-id="${aid}">✕ 外す</button>
                      </div>
                    </div>
                  </div>
                `;
              }

              if (item.kind === 'acquired_dpa' || item.kind === 'proposed_dpa') {
                const isProposed = item.kind === 'proposed_dpa';
                const areaLabel = areaNames[item.attraction.area] || item.attraction.area;
                return `
                  <div class="tl-item">
                    <div class="tl-time">${startStr}<span class="tl-time-end">〜${endStr}</span></div>
                    <div class="tl-body kind-${item.kind}">
                      <div class="tl-title">
                        ⚡ [DPA${isProposed ? '提案' : '取得済'}] ${escapeHtml(item.attraction.name)}
                      </div>
                      <div class="tl-meta">
                        ${escapeHtml(areaLabel)} ・ 枠 ${minToTime(item.windowStartMin)}〜${minToTime(item.windowEndMin)} ・ 待ち約${item.waitMin}分
                        ${isProposed ? ` ・ ${minToTime(item.purchasedAtMin)}頃購入推奨 (${formatYen(item.price)} / 約${item.savedMin}分短縮)` : ''}
                      </div>
                    </div>
                  </div>
                `;
              }

              if (item.kind === 'planned_dining' && item.restaurant) {
                const rest = item.restaurant;
                const areaLabel = areaNames[rest.area] || rest.area;
                const tok = escapeHtml(item.planToken);
                const modeLabel = ORDER_MODE_LABELS[item.orderMode] || '店頭並び';
                const canChangeMode = rest.mobileOrder || rest.prioritySeating;
                return `
                  <div class="tl-item">
                    <div class="tl-time">${startStr}<span class="tl-time-end">〜${endStr}</span></div>
                    <div class="tl-body kind-fixed_event">
                      <div class="tl-title">
                        🍽 ${escapeHtml(rest.name)}
                        <span class="badge ${item.orderMode === 'standby' ? 'badge-want' : 'badge-live'}">${escapeHtml(modeLabel)}</span>
                        ${item.planOrderIndex ? `<span class="badge badge-plan">計画 #${item.planOrderIndex}</span>` : ''}
                      </div>
                      <div class="tl-meta">
                        ${escapeHtml(areaLabel)} ・ 待ち約${item.waitMin}分${item.waitInfo?.isLiveOverride ? '(実測)' : '(予測)'}${item.waitInfo?.savedByBookingMin > 0 ? `（店頭より-${item.waitInfo.savedByBookingMin}分）` : ''} ・ 食事目安${rest.mealDurationMin}分
                      </div>
                      <div class="tl-reorder-actions">
                        <button type="button" class="tl-mini-btn" data-action="tl-plan-move" data-attr-id="${tok}" data-dir="up">↑ 前へ</button>
                        <button type="button" class="tl-mini-btn" data-action="tl-plan-move" data-attr-id="${tok}" data-dir="down">↓ 後へ</button>
                        <button type="button" class="tl-mini-btn" data-action="tl-plan-move" data-attr-id="${tok}" data-dir="top">🔝 次へ</button>
                        ${canChangeMode ? `<button type="button" class="tl-mini-btn" data-action="tl-rest-toggle-mode" data-rest-id="${escapeHtml(rest.id)}">🔄 MO/PS切替</button>` : ''}
                        <button type="button" class="tl-mini-btn is-danger" data-action="tl-plan-remove" data-attr-id="${tok}">✕ 外す</button>
                      </div>
                    </div>
                  </div>
                `;
              }

              if (item.kind === 'fixed_event') {
                const areaLabel = areaNames[item.area] || item.area;
                const catLabel = CATEGORY_LABELS[item.event.category] || '予定';
                const rest = item.restaurant;
                const modeLabel = rest ? ORDER_MODE_LABELS[item.orderMode] || '店頭並び' : '';
                return `
                  <div class="tl-item">
                    <div class="tl-time">${startStr}<span class="tl-time-end">〜${endStr}</span></div>
                    <div class="tl-body kind-fixed_event">
                      <div class="tl-title">
                        ${rest ? '🍽' : '📌'} [${escapeHtml(catLabel)}] ${escapeHtml(item.event.title)}
                        ${rest ? `<span class="badge ${item.orderMode === 'standby' ? 'badge-want' : 'badge-live'}">${escapeHtml(modeLabel)}</span>` : ''}
                      </div>
                      <div class="tl-meta">
                        ${escapeHtml(areaLabel)}
                        ${
                          rest && item.waitInfo
                            ? ` ・ 待ち約${item.waitMin}分${item.waitInfo.isLiveOverride ? '(実測)' : '(予測)'}${item.waitInfo.savedByBookingMin > 0 ? `（店頭より-${item.waitInfo.savedByBookingMin}分）` : ''} ・ 食事目安${rest.mealDurationMin}分`
                            : ''
                        }
                      </div>
                    </div>
                  </div>
                `;
              }

              // free_time
              const areaLabel = areaNames[item.area] || item.area;
              return `
                <div class="tl-item">
                  <div class="tl-time">${startStr}<span class="tl-time-end">〜${endStr}</span></div>
                  <div class="tl-body kind-free_time">
                    <div class="tl-title">☕ 休憩・フリータイム (${item.durationMin}分)</div>
                    <div class="tl-meta">${escapeHtml(areaLabel)} 周辺で次の予定まで待機</div>
                  </div>
                </div>
              `;
            })
            .join('');

    els.panels.timeline.innerHTML = `
      <div class="card">
        <h2 class="card-title">残り時間サマリー</h2>
        <div class="muted">
          総徒歩移動 <strong>${s.totalWalkMin}分</strong>・
          総待ち <strong>${s.totalWaitMin}分</strong>${s.restaurantWaitMin > 0 ? `（施設${s.attractionWaitMin}分＋食事${s.restaurantWaitMin}分）` : ''}・
          DPA合計 <strong>${formatYen(s.totalDpaCost)}</strong>（取得済${formatYen(s.acquiredDpaCost)} + 提案${formatYen(s.proposedDpaCost)}）・
          必須達成見込み <strong>${s.mustAchievable}/${s.mustTotal}</strong>
        </div>
      </div>
      ${missedHtml}
      ${planControlHtml}
      <div class="section-heading">
        <span>推奨タイムライン (${minToTime(result.startMin)} 〜 ${state.settings.leaveTime})</span>
      </div>
      <div class="timeline-list">
        ${itemsHtml}
      </div>
    `;
  }

  function renderAreaOptions(selectedArea) {
    return areaOrder
      .map(
        (id) =>
          `<option value="${escapeHtml(id)}" ${id === selectedArea ? 'selected' : ''}>${escapeHtml(areaNames[id])}</option>`
      )
      .join('');
  }

  function renderLive(state, result) {
    const isLive = Boolean(state.live.active);
    const currentMin = timeToMin(state.live.currentTime, 540);
    const dpaAttrs = attractions.filter((a) => a.dpa_available);

    const dpaListHtml =
      state.live.dpas.length === 0
        ? '<p class="muted" style="margin:8px 0 0;">登録済みのDPAはありません。</p>'
        : `
          <div class="item-list">
            ${state.live.dpas
              .map((d) => {
                const attr = attractionsById.get(d.attractionId);
                return `
                  <div class="list-item">
                    <div class="list-item-main">
                      <div class="list-item-title">
                        ${escapeHtml(attr?.name || d.attractionId)}
                        ${d.used ? '<span class="badge badge-live">使用済</span>' : '<span class="badge badge-dpa">有効</span>'}
                      </div>
                      <div class="list-item-sub">
                        利用 ${escapeHtml(d.startTime)}〜${escapeHtml(d.endTime)} ・ 購入 ${escapeHtml(d.purchasedAt)} ・ ${formatYen(d.price)}
                      </div>
                    </div>
                    <button type="button" class="btn btn-sm btn-secondary" data-action="toggle-dpa-used" data-dpa-id="${escapeHtml(d.id)}">
                      ${d.used ? '戻す' : '使用済'}
                    </button>
                    <button type="button" class="btn btn-sm btn-outline-danger" data-action="delete-dpa" data-dpa-id="${escapeHtml(d.id)}">
                      削除
                    </button>
                  </div>
                `;
              })
              .join('')}
          </div>
        `;

    const filteredAttrs = attractions.filter((attr) => {
      const p = state.settings.priorities[attr.id] ?? 'want';
      if (liveFilter === 'must') return p === 'must';
      if (liveFilter === 'remaining') {
        return p !== 'skip' && !state.live.completedIds.includes(attr.id);
      }
      return true;
    });

    const attrRowsHtml =
      filteredAttrs.length === 0
        ? '<p class="muted" style="margin:8px 0 0;">該当するアトラクションがありません。</p>'
        : filteredAttrs
            .map((attr) => {
              const isDone = state.live.completedIds.includes(attr.id);
              const status = state.live.statusOverrides[attr.id] || 'open';
              const dpaStock = state.live.dpaStatusOverrides?.[attr.id] || 'available';
              const overrideVal = state.live.waitOverrides[attr.id];
              const expected = getWaitInfo(attr, currentMin, state, false, result.calibration).expectedWait;
              const areaLabel = areaNames[attr.area] || attr.area;
              const stats = getAttractionStats(attr.id);
              const predSellout = attr.dpa_available
                ? predictDpaSelloutMin(attr.id, result.effectiveCrowdFactor)
                : null;

              return `
                <div class="attr-row" data-search-text="${escapeHtml(buildSearchHaystack([...getAttrSearchKeywords(attr), areaLabel]))}">
                  <div class="attr-row-head">
                    <div>
                      <div class="attr-row-name">${escapeHtml(attr.name)}</div>
                      <div class="attr-row-meta">
                        <span>${escapeHtml(areaLabel)}</span>
                        <span>・予測 ${expected}分</span>
                        ${stats.dpaAvgSellout ? `<span>・平均完売 ${escapeHtml(stats.dpaAvgSellout)}</span>` : ''}
                      </div>
                    </div>
                  </div>
                  <div class="live-attr-controls">
                    <button
                      type="button"
                      class="done-toggle ${isDone ? 'is-done' : ''}"
                      data-action="toggle-completed"
                      data-attr-id="${escapeHtml(attr.id)}"
                    >
                      <span>${isDone ? '✓ 体験済' : '○ 未体験'}</span>
                    </button>
                    <div class="wait-input-wrap">
                      <input
                        type="number"
                        inputmode="numeric"
                        min="0"
                        max="360"
                        class="input"
                        placeholder="${expected}"
                        value="${typeof overrideVal === 'number' ? overrideVal : ''}"
                        data-action="set-wait-override"
                        data-attr-id="${escapeHtml(attr.id)}"
                        aria-label="${escapeHtml(attr.name)}の待ち時間"
                      />
                      <span class="wait-unit">分</span>
                    </div>
                  </div>
                  <div class="segmented" role="group" aria-label="${escapeHtml(attr.name)}の運営状況">
                    <button type="button" class="seg-btn ${status === 'open' ? 'is-active' : ''}" data-action="set-status" data-attr-id="${escapeHtml(attr.id)}" data-status="open">運営中</button>
                    <button type="button" class="seg-btn ${status === 'suspended' ? 'is-active is-suspended' : ''}" data-action="set-status" data-attr-id="${escapeHtml(attr.id)}" data-status="suspended">シス調</button>
                    <button type="button" class="seg-btn ${status === 'closed' ? 'is-active is-closed' : ''}" data-action="set-status" data-attr-id="${escapeHtml(attr.id)}" data-status="closed">案内終了</button>
                  </div>
                  ${
                    attr.dpa_available
                      ? `
                        <div class="dpa-stock-row">
                          <span class="muted">DPA在庫${predSellout ? `（予測完売 ${minToTime(predSellout)}）` : ''}</span>
                          <div class="segmented segmented-2" role="group" aria-label="${escapeHtml(attr.name)}のDPA販売状況">
                            <button type="button" class="seg-btn ${dpaStock === 'available' ? 'is-active is-want' : ''}" data-action="set-dpa-status" data-attr-id="${escapeHtml(attr.id)}" data-dpa-status="available">販売中</button>
                            <button type="button" class="seg-btn ${dpaStock === 'sold_out' ? 'is-active is-closed' : ''}" data-action="set-dpa-status" data-attr-id="${escapeHtml(attr.id)}" data-dpa-status="sold_out">完売</button>
                          </div>
                        </div>
                      `
                      : ''
                  }
                </div>
              `;
            })
            .join('');

    const defaultDpaAttr = dpaAttrs[0];
    const dpaCool = result.dpaStatus;

    const restWaitMap = state.live.restaurantWaitOverrides || {};
    const restStatusMap = state.live.restaurantStatusOverrides || {};
    const filteredRests = RESTAURANTS.filter((r) => {
      if (liveRestFilter === 'popular') return Boolean(r.mobileOrder || r.prioritySeating);
      return true;
    });
    const restRowsHtml =
      filteredRests.length === 0
        ? '<p class="muted" style="margin:8px 0 0;">該当するレストランがありません。</p>'
        : filteredRests
            .map((rest) => {
              const status = restStatusMap[rest.id] || 'open';
              const overrideVal = restWaitMap[rest.id];
              const expected = getRestaurantWaitInfo(rest, currentMin, state, {
                orderMode: 'standby',
                isNearTerm: false,
                calibration: result.calibration,
              }).expectedWait;
              const areaLabel = areaNames[rest.area] || rest.area;
              const featureBadges = [
                rest.mobileOrder ? '📱MO対応' : '',
                rest.prioritySeating ? '🎟PS対象' : '',
              ]
                .filter(Boolean)
                .join(' ');
              return `
                <div class="attr-row" data-search-text="${escapeHtml(buildSearchHaystack([...getRestSearchKeywords(rest), areaLabel]))}">
                  <div class="attr-row-head">
                    <div>
                      <div class="attr-row-name">${escapeHtml(rest.name)}</div>
                      <div class="attr-row-meta">
                        <span>${escapeHtml(areaLabel)}</span>
                        <span>・予測 ${expected}分</span>
                        ${featureBadges ? `<span>・${escapeHtml(featureBadges)}</span>` : ''}
                      </div>
                    </div>
                  </div>
                  <div class="live-attr-controls" style="justify-content:space-between;">
                    <div class="segmented segmented-2" role="group" aria-label="${escapeHtml(rest.name)}の営業状況" style="flex:1;margin-top:0;">
                      <button type="button" class="seg-btn ${status === 'open' ? 'is-active' : ''}" data-action="set-rest-status" data-rest-id="${escapeHtml(rest.id)}" data-status="open">営業中</button>
                      <button type="button" class="seg-btn ${status === 'closed' ? 'is-active is-closed' : ''}" data-action="set-rest-status" data-rest-id="${escapeHtml(rest.id)}" data-status="closed">案内終了</button>
                    </div>
                    <div class="wait-input-wrap">
                      <input
                        type="number"
                        inputmode="numeric"
                        min="0"
                        max="180"
                        class="input"
                        placeholder="${expected}"
                        value="${typeof overrideVal === 'number' ? overrideVal : ''}"
                        data-action="set-rest-wait-override"
                        data-rest-id="${escapeHtml(rest.id)}"
                        aria-label="${escapeHtml(rest.name)}の待ち時間"
                      />
                      <span class="wait-unit">分</span>
                    </div>
                  </div>
                </div>
              `;
            })
            .join('');

    els.panels.live.innerHTML = `
      <div class="card">
        <div class="switch-row">
          <div>
            <div class="card-title" style="margin:0;">当日モード（使う日だけON）</div>
            <div class="muted">${isLive ? '現在時刻とリアルタイム状況で最適化中' : 'OFF時は事前計画モード。ここを編集すると自動でONになります'}</div>
          </div>
          <input
            type="checkbox"
            id="live-active-toggle"
            class="switch-input"
            ${isLive ? 'checked' : ''}
            aria-label="当日モードを有効にする"
          />
        </div>
      </div>

      <div class="card">
        <h2 class="card-title">現在ステータス</h2>
        <div class="field">
          <label class="field-label" for="live-current-time">現在時刻</label>
          <div class="input-row">
            <input type="time" id="live-current-time" class="input" value="${escapeHtml(state.live.currentTime)}" />
            <button type="button" class="btn btn-teal" data-action="set-now-time">今</button>
          </div>
        </div>
        <div class="field">
          <label class="field-label" for="live-current-area">現在地エリア</label>
          <div class="input-row">
            <select id="live-current-area" class="select">
              ${renderAreaOptions(state.live.currentArea)}
            </select>
            <button type="button" class="btn btn-secondary" data-action="open-map-picker">🗺 マップ</button>
          </div>
          ${
            state.live.currentPos
              ? `<div class="muted" style="margin-top:4px;">ピン指定中: ${escapeHtml(state.live.currentPos.label)}</div>`
              : ''
          }
        </div>
      </div>

      <div class="card">
        <h2 class="card-title">DPA管理（2026年クールダウン対応）</h2>
        <div class="muted" style="margin-bottom:8px;">
          次回購入可能：<strong>${dpaCool.canBuyNow ? '今すぐ購入可能' : `${minToTime(dpaCool.nextAvailableMin)}〜`}</strong>
          （${escapeHtml(dpaCool.cooldownRuleText)}）<br />
          残予算：<strong>${formatYen(dpaCool.remainingBudget)}</strong> ／ 残り枚数：<strong>${dpaCool.remainingCount}枚</strong>
        </div>

        <form id="form-add-dpa">
          <div class="field">
            <label class="field-label" for="dpa-attr-select">取得したアトラクション</label>
            <select id="dpa-attr-select" class="select" required>
              ${dpaAttrs
                .map(
                  (a) =>
                    `<option value="${escapeHtml(a.id)}">${escapeHtml(a.name)} (${formatYen(a.dpa_price)})</option>`
                )
                .join('')}
            </select>
          </div>
          <div class="form-grid">
            <div class="field">
              <label class="field-label" for="dpa-purchased-at">購入時刻</label>
              <div class="input-row">
                <input type="time" id="dpa-purchased-at" class="input" value="${escapeHtml(state.live.currentTime)}" required />
                <button type="button" class="btn btn-sm btn-secondary" data-action="dpa-now">今</button>
              </div>
            </div>
            <div class="field">
              <label class="field-label" for="dpa-price">金額 (円)</label>
              <input type="number" inputmode="numeric" id="dpa-price" class="input" value="${defaultDpaAttr?.dpa_price ?? 2000}" min="0" step="100" required />
            </div>
          </div>
          <div class="form-grid">
            <div class="field">
              <label class="field-label" for="dpa-start-time">利用開始</label>
              <input type="time" id="dpa-start-time" class="input" value="11:00" required />
            </div>
            <div class="field">
              <label class="field-label" for="dpa-end-time">利用終了</label>
              <input type="time" id="dpa-end-time" class="input" value="12:00" required />
            </div>
          </div>
          <button type="submit" class="btn btn-primary btn-block" style="margin-top:8px;">DPAを登録する</button>
        </form>
        ${dpaListHtml}
      </div>

      <div class="card">
        <h2 class="card-title">待ち時間・体験済み・運営状況</h2>
        <div class="filter-chips">
          <button type="button" class="chip-btn ${liveFilter === 'all' ? 'is-active' : ''}" data-action="set-live-filter" data-filter="all">すべて (${attractions.length})</button>
          <button type="button" class="chip-btn ${liveFilter === 'must' ? 'is-active' : ''}" data-action="set-live-filter" data-filter="must">必須のみ</button>
          <button type="button" class="chip-btn ${liveFilter === 'remaining' ? 'is-active' : ''}" data-action="set-live-filter" data-filter="remaining">未体験</button>
        </div>
        <div class="search-filter-wrap">
          <input
            type="search"
            id="live-attr-search"
            class="input combo-input"
            value="${escapeHtml(liveAttrQuery)}"
            placeholder="🔍 アトラクション名で検索（例：ソアリン・インディ）"
            autocomplete="off"
            aria-label="アトラクション名で検索"
          />
          <button type="button" class="combo-clear-btn" data-action="clear-search-filter" data-target="live-attr" aria-label="検索をクリア">✕</button>
        </div>
        <div id="live-attr-list">${attrRowsHtml}</div>
      </div>

      <div class="card">
        <h2 class="card-title">🍽 レストラン待ち時間・営業状況</h2>
        <div class="filter-chips">
          <button type="button" class="chip-btn ${liveRestFilter === 'popular' ? 'is-active' : ''}" data-action="set-live-rest-filter" data-filter="popular">MO・PS対応</button>
          <button type="button" class="chip-btn ${liveRestFilter === 'all' ? 'is-active' : ''}" data-action="set-live-rest-filter" data-filter="all">すべて (${RESTAURANTS.length})</button>
        </div>
        <div class="search-filter-wrap">
          <input
            type="search"
            id="live-rest-search"
            class="input combo-input"
            value="${escapeHtml(liveRestQuery)}"
            placeholder="🔍 レストラン名で検索（例：アレンデール・ザンビ）"
            autocomplete="off"
            aria-label="レストラン名で検索"
          />
          <button type="button" class="combo-clear-btn" data-action="clear-search-filter" data-target="live-rest" aria-label="検索をクリア">✕</button>
        </div>
        <div id="live-rest-list">${restRowsHtml}</div>
      </div>

      <div class="card">
        <div class="section-heading" style="margin-top:0;">
          <span>現在情報の一括取り込み（TDR Waits / JSON）</span>
          ${state.live.lastImportedAt ? `<span class="badge badge-live">最終取込 ${escapeHtml(state.live.lastImportedAt)}</span>` : ''}
        </div>
        <div class="external-links-row">
          <a href="${escapeHtml(TDR_WAITS_URLS.attractions)}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-secondary">TDR Waits (TDS待ち時間) ↗</a>
          <a href="${escapeHtml(TDR_WAITS_URLS.restaurants)}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-secondary">レストラン待ち (TDR Waits) ↗</a>
          <a href="${escapeHtml(TDR_WAITS_URLS.dpa)}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-secondary">DPA完売状況 ↗</a>
        </div>
        <p class="muted" style="margin:6px 0 8px;">
          TDR Waits のTDS画面を全選択コピーしてそのまま貼り付けるだけで、<strong>待ち時間・休止/終了・DPA完売</strong>を一括反映します（従来のJSON <code>{"soaring": 110}</code> や簡易テキスト <code>ソアリン 120</code> も可）。
        </p>
        <div class="field">
          <textarea
            id="bulk-wait-json"
            class="textarea"
            placeholder="TDR Waitsのコピー結果 または {&quot;frozen_journey&quot;: 60, &quot;soaring&quot;: 110} を貼り付け"
          >${escapeHtml(bulkImportDraft)}</textarea>
        </div>
        <div class="input-row">
          <button type="button" class="btn btn-teal" style="flex:1;" data-action="import-wait-json">一括反映</button>
          <button type="button" class="btn btn-secondary" data-action="clear-wait-overrides">上書き全クリア</button>
        </div>
      </div>
    `;
    applyLiveAttrFilter();
    applyLiveRestFilter();
  }

  function renderLandmarksSvg(lm) {
    if (!lm) return '';
    return `
      <g class="map-landmarks" pointer-events="none">
        <!-- アクアスフィア -->
        <g transform="translate(${lm.aquasphere.x}, ${lm.aquasphere.y})">
          <circle r="11" fill="#bae6fd" opacity="0.65" />
          <circle r="7.5" fill="url(#sphere-grad)" stroke="#ffffff" stroke-width="1.2" />
          <ellipse rx="7.5" ry="2.8" fill="none" stroke="rgba(255,255,255,0.65)" stroke-width="0.9" />
          <ellipse rx="2.8" ry="7.5" fill="none" stroke="rgba(255,255,255,0.65)" stroke-width="0.9" />
        </g>

        <!-- プロメテウス火山（多層リッジ＋カルデラ＋蒸気） -->
        <g transform="translate(${lm.volcano.x}, ${lm.volcano.y})">
          <ellipse cx="0" cy="12" rx="26" ry="9" fill="rgba(51,65,85,0.22)" />
          <path d="M -24 11 L -9 -14 L -3 -19 L 4 -19 L 11 -12 L 24 11 Z" fill="url(#volcano-grad)" stroke="#334155" stroke-width="1.3" stroke-linejoin="round" />
          <path d="M -11 10 L -3 -14 L 4 -14 L 12 10 Z" fill="#64748b" opacity="0.45" />
          <ellipse cx="0" cy="-19" rx="4.2" ry="1.8" fill="#fb923c" stroke="#7c2d12" stroke-width="0.8" />
          <circle cx="-2" cy="-24" r="2.2" fill="rgba(255,255,255,0.75)" />
          <circle cx="2" cy="-28" r="3" fill="rgba(255,255,255,0.55)" />
        </g>

        <!-- S.S.コロンビア号 -->
        <g transform="translate(${lm.ss_columbia.x}, ${lm.ss_columbia.y})">
          <path d="M -18 2 L 16 2 L 21 -4 L -15 -4 Z" fill="#ffffff" stroke="#1e293b" stroke-width="1.2" />
          <rect x="-12" y="-8" width="22" height="4" rx="1" fill="#f8fafc" stroke="#475569" stroke-width="0.9" />
          <rect x="-7" y="-13" width="4" height="5" fill="#dc2626" stroke="#1e293b" stroke-width="0.8" />
          <rect x="1" y="-13" width="4" height="5" fill="#dc2626" stroke="#1e293b" stroke-width="0.8" />
          <line x1="-7" y1="-13" x2="-3" y2="-13" stroke="#0f172a" stroke-width="1.8" />
          <line x1="1" y1="-13" x2="5" y2="-13" stroke="#0f172a" stroke-width="1.8" />
        </g>

        <!-- タワー・オブ・テラー（ホテルハイタワー） -->
        <g transform="translate(${lm.tot_hotel.x}, ${lm.tot_hotel.y})">
          <rect x="-10" y="-6" width="20" height="14" rx="1.5" fill="#d6b49c" stroke="#7c5338" stroke-width="1.1" />
          <rect x="-5" y="-17" width="10" height="12" fill="#c79e82" stroke="#7c5338" stroke-width="1.1" />
          <polygon points="-6,-17 0,-23 6,-17" fill="#5b7c73" stroke="#374b45" stroke-width="1" />
          <rect x="-10" y="-11" width="4" height="5" fill="#b48a6e" stroke="#7c5338" stroke-width="0.9" />
          <rect x="6" y="-11" width="4" height="5" fill="#b48a6e" stroke="#7c5338" stroke-width="0.9" />
        </g>

        <!-- トリトンズ・キングダム -->
        <g transform="translate(${lm.triton_castle.x}, ${lm.triton_castle.y})">
          <path d="M -13 6 Q 0 -10 13 6 Z" fill="#f9a8d4" stroke="#be185d" stroke-width="1.1" />
          <polygon points="-7,-1 -4,-13 -1,-1" fill="#fbcfe8" stroke="#be185d" stroke-width="0.9" />
          <polygon points="1,-1 4,-13 7,-1" fill="#67e8f9" stroke="#0e7490" stroke-width="0.9" />
          <polygon points="-2.5,-4 0,-17 2.5,-4" fill="#fde047" stroke="#b45309" stroke-width="0.9" />
        </g>

        <!-- アラビアンコースト宮殿ドーム -->
        <g transform="translate(${lm.arabian_dome.x}, ${lm.arabian_dome.y})">
          <rect x="-10" y="-2" width="20" height="9" rx="1.5" fill="#fef3c7" stroke="#b45309" stroke-width="1" />
          <path d="M -7 -2 C -7 -11, 7 -11, 7 -2 Z" fill="#f59e0b" stroke="#92400e" stroke-width="1" />
          <line x1="0" y1="-11" x2="0" y2="-15" stroke="#92400e" stroke-width="1.2" />
          <rect x="-12" y="-9" width="3" height="16" fill="#fde68a" stroke="#b45309" stroke-width="0.8" />
          <rect x="9" y="-9" width="3" height="16" fill="#fde68a" stroke="#b45309" stroke-width="0.8" />
        </g>

        <!-- ロストリバー・古代神殿ピラミッド -->
        <g transform="translate(${lm.mayan_temple.x}, ${lm.mayan_temple.y})">
          <rect x="-13" y="2" width="26" height="5" fill="#a8a29e" stroke="#44403c" stroke-width="1" />
          <rect x="-9.5" y="-3" width="19" height="5" fill="#d6d3d1" stroke="#44403c" stroke-width="1" />
          <rect x="-6" y="-8" width="12" height="5" fill="#a8a29e" stroke="#44403c" stroke-width="1" />
          <rect x="-3" y="-12" width="6" height="4" fill="#78716c" stroke="#44403c" stroke-width="1" />
        </g>

        <!-- アレンデール城＆ノースマウンテン -->
        <g transform="translate(${lm.arendelle_castle.x}, ${lm.arendelle_castle.y})">
          <polygon points="-14,7 -2,-15 10,7" fill="#cbd5e1" stroke="#64748b" stroke-width="1" />
          <polygon points="-6,-8 -2,-15 2,-8" fill="#ffffff" />
          <rect x="2" y="-3" width="10" height="10" fill="#e0e7ff" stroke="#4338ca" stroke-width="1" />
          <polygon points="1,-3 7,-13 13,-3" fill="#6366f1" stroke="#312e81" stroke-width="0.9" />
        </g>
      </g>
    `;
  }

  function centerMapOnPoint(x, y) {
    const vp = document.getElementById('map-viewport');
    if (!vp) return;
    const svg = document.getElementById('park-svg');
    if (!svg) return;
    const scaleX = svg.clientWidth / VIEWBOX.width;
    const scaleY = svg.clientHeight / VIEWBOX.height;
    const targetLeft = Math.max(0, x * scaleX - vp.clientWidth / 2);
    const targetTop = Math.max(0, y * scaleY - vp.clientHeight / 2);
    vp.scrollTo({ left: targetLeft, top: targetTop, behavior: 'smooth' });
  }

  function updateMapZoomBadge() {
    const resetBtn = els.panels.map.querySelector('[data-action="map-zoom-reset"]');
    if (resetBtn) {
      resetBtn.textContent = mapZoom <= 1.02 ? '1x' : `${mapZoom.toFixed(1)}x`;
    }
  }

  function applyMapZoomInPlace(nextZoom, anchorViewX = null, anchorViewY = null) {
    const clamped = Math.max(MIN_MAP_ZOOM, Math.min(MAX_MAP_ZOOM, Number(nextZoom)));
    const vp = document.getElementById('map-viewport');
    const svg = document.getElementById('park-svg');
    if (!vp || !svg || !svg.clientWidth || !svg.clientHeight) {
      mapZoom = clamped;
      return;
    }

    const ax = anchorViewX === null ? vp.clientWidth / 2 : anchorViewX;
    const ay = anchorViewY === null ? vp.clientHeight / 2 : anchorViewY;
    const ratioX = (vp.scrollLeft + ax) / svg.clientWidth;
    const ratioY = (vp.scrollTop + ay) / svg.clientHeight;

    mapZoom = clamped;
    svg.style.width = `${(mapZoom * 100).toFixed(1)}%`;

    const newW = svg.clientWidth;
    const newH = svg.clientHeight;
    vp.scrollLeft = Math.max(0, ratioX * newW - ax);
    vp.scrollTop = Math.max(0, ratioY * newH - ay);
    updateMapZoomBadge();
  }

  function normalizeSearchText(str) {
    return String(str || '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[\u3041-\u3096]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0x60))
      .replace(/[\s・：:！!＆&、。,.「」()（）\-]+/g, '');
  }

  function buildSearchHaystack(parts) {
    return parts
      .filter(Boolean)
      .map((p) => normalizeSearchText(p))
      .filter(Boolean)
      .join(' ');
  }

  function scoreSearchMatch(query, primaryParts, secondaryParts = []) {
    const q = normalizeSearchText(query);
    if (!q) return 0;
    const normPrimary = primaryParts.map((p) => normalizeSearchText(p)).filter(Boolean);
    if (normPrimary.some((s) => s.startsWith(q))) return 0;
    if (normPrimary.some((s) => s.includes(q))) return 1;
    const normSecondary = secondaryParts.map((p) => normalizeSearchText(p)).filter(Boolean);
    if (normSecondary.some((s) => s.includes(q))) return 2;
    return -1;
  }

  function getAttrSearchKeywords(attr) {
    const stats = getAttractionStats(attr.id);
    return [attr.name, ATTRACTION_COORDS[attr.id]?.shortLabel, ...(stats?.aliases || [])].filter(Boolean);
  }

  function getRestSearchKeywords(rest) {
    return [rest.name, rest.shortLabel, ...(rest.aliases || [])].filter(Boolean);
  }

  function closeAllComboMenus(exceptMenuEl = null) {
    document.querySelectorAll('.combo-menu').forEach((menu) => {
      if (menu !== exceptMenuEl) {
        menu.hidden = true;
      }
    });
  }

  function openComboMenu(menuEl, html) {
    if (!menuEl) return;
    closeAllComboMenus(menuEl);
    menuEl.innerHTML = html;
    menuEl.hidden = false;
  }

  function renderComboItemsHtml(targetName, items, emptyText) {
    if (items.length === 0) {
      return `<div class="combo-empty">${escapeHtml(emptyText)}</div>`;
    }
    return items
      .map(
        (it) => `
          <button
            type="button"
            class="combo-item"
            data-combo-target="${escapeHtml(targetName)}"
            data-combo-value="${escapeHtml(it.value)}"
            data-combo-label="${escapeHtml(it.label)}"
          >
            <span class="combo-item-icon" aria-hidden="true">${it.icon}</span>
            <span class="combo-item-body">
              <span class="combo-item-title">${escapeHtml(it.title)}</span>
              ${it.sub ? `<span class="combo-item-sub">${escapeHtml(it.sub)}</span>` : ''}
            </span>
          </button>
        `
      )
      .join('');
  }

  function buildMapOriginCandidates(state, result, rawQuery) {
    const isLive = Boolean(state?.live?.active);
    const matches = [];
    for (const a of attractions) {
      const wi = getWaitInfo(a, result.startMin, state, true, result.calibration);
      const areaLabel = areaNames[a.area] || a.area;
      const score = scoreSearchMatch(rawQuery, getAttrSearchKeywords(a), [areaLabel]);
      if (score >= 0) {
        matches.push({
          score,
          groupOrder: 1,
          value: `attr:${a.id}`,
          label: `${a.name}付近`,
          icon: '🎢',
          title: a.name,
          sub: `${areaLabel} ・ 待ち${wi.effectiveWait}分`,
        });
      }
    }
    for (const r of RESTAURANTS) {
      const rwi = getRestaurantWaitInfo(r, result.startMin, state, {
        orderMode: 'standby',
        isNearTerm: true,
        calibration: result.calibration,
      });
      const areaLabel = areaNames[r.area] || r.area;
      const score = scoreSearchMatch(rawQuery, getRestSearchKeywords(r), [areaLabel]);
      if (score >= 0) {
        matches.push({
          score,
          groupOrder: 2,
          value: `rest:${r.id}`,
          label: `${r.name}付近`,
          icon: '🍽',
          title: r.name,
          sub: `${areaLabel} ・ 待ち${rwi.standbyWait}分`,
        });
      }
    }
    for (const id of areaOrder) {
      const areaLabel = areaNames[id] || id;
      const score = scoreSearchMatch(rawQuery, [areaLabel], ['エリア中心']);
      if (score >= 0) {
        matches.push({
          score,
          groupOrder: 0,
          value: `area:${id}`,
          label: `${areaLabel}（エリア中心）`,
          icon: '🗺',
          title: `${areaLabel}（エリア中心）`,
          sub: isLive ? 'エリア中心に移動' : '開始エリアとして設定',
        });
      }
    }
    matches.sort((a, b) => a.score - b.score || a.groupOrder - b.groupOrder);
    const list = normalizeSearchText(rawQuery) ? matches : matches.slice(0, 25);
    return renderComboItemsHtml('map-origin', list, '一致する現在地候補が見つかりません');
  }

  function buildMapDestCandidates(state, result, rawQuery) {
    const isLive = Boolean(state?.live?.active);
    const matches = [];
    for (const a of attractions) {
      const st = isLive ? state.live.statusOverrides?.[a.id] ?? 'open' : 'open';
      const wi = getWaitInfo(a, result.startMin, state, true, result.calibration);
      const stLabel = st === 'open' ? `待ち${wi.effectiveWait}分` : st === 'suspended' ? '休止' : '案内終了';
      const areaLabel = areaNames[a.area] || a.area;
      const score = scoreSearchMatch(rawQuery, getAttrSearchKeywords(a), [areaLabel]);
      if (score >= 0) {
        matches.push({
          score,
          groupOrder: 0,
          value: `attr:${a.id}`,
          label: a.name,
          icon: '🎢',
          title: a.name,
          sub: `${areaLabel} ・ ${stLabel}`,
        });
      }
    }
    for (const r of RESTAURANTS) {
      const st = isLive ? state.live.restaurantStatusOverrides?.[r.id] ?? 'open' : 'open';
      const wi = getRestaurantWaitInfo(r, result.startMin, state, {
        orderMode: 'standby',
        isNearTerm: true,
        calibration: result.calibration,
      });
      const stLabel = st === 'open' ? `待ち${wi.standbyWait}分` : '案内終了';
      const tags = [r.mobileOrder ? 'MO' : '', r.prioritySeating ? 'PS' : ''].filter(Boolean).join('/');
      const areaLabel = areaNames[r.area] || r.area;
      const score = scoreSearchMatch(rawQuery, getRestSearchKeywords(r), [areaLabel, tags]);
      if (score >= 0) {
        matches.push({
          score,
          groupOrder: 1,
          value: `rest:${r.id}`,
          label: r.name,
          icon: '🍽',
          title: r.name,
          sub: `${areaLabel} ・ ${stLabel}${tags ? ` (${tags})` : ''}`,
        });
      }
    }
    matches.sort((a, b) => a.score - b.score || a.groupOrder - b.groupOrder);
    return renderComboItemsHtml('map-dest', matches, '一致する施設・お店が見つかりません');
  }

  function buildSettingsRestCandidates(rawQuery) {
    const q = normalizeSearchText(rawQuery);
    const items = [];
    if (!q) {
      items.push({
        score: 0,
        value: '',
        label: '',
        icon: '📝',
        title: '指定なし（自由入力）',
        sub: '下の予定名に自由入力します',
      });
    }
    const restMatches = [];
    for (const r of RESTAURANTS) {
      const areaLabel = areaNames[r.area] || r.area;
      const tags = [r.mobileOrder ? 'MO対応' : '', r.prioritySeating ? 'PS対象' : ''].filter(Boolean).join(' / ');
      const score = scoreSearchMatch(rawQuery, getRestSearchKeywords(r), [areaLabel, tags]);
      if (score >= 0) {
        restMatches.push({
          score,
          value: r.id,
          label: r.name,
          icon: '🍽',
          title: r.name,
          sub: `${areaLabel}${tags ? ` ・ ${tags}` : ''}`,
        });
      }
    }
    restMatches.sort((a, b) => a.score - b.score);
    return renderComboItemsHtml('ev-rest', [...items, ...restMatches], '一致するレストランが見つかりません');
  }

  function applyFilteredRows(containerSelector, query) {
    const container = document.querySelector(containerSelector);
    if (!container) return;
    const q = normalizeSearchText(query);
    let visibleCount = 0;
    container.querySelectorAll('.attr-row').forEach((row) => {
      const hay = row.dataset.searchText || '';
      const hit = !q || hay.includes(q);
      row.hidden = !hit;
      if (hit) visibleCount += 1;
    });
    container.querySelectorAll('.area-group').forEach((group) => {
      const anyVisible = Array.from(group.querySelectorAll('.attr-row')).some((row) => !row.hidden);
      group.hidden = !anyVisible;
    });
    let emptyEl = container.querySelector('.search-empty-msg');
    if (visibleCount === 0 && q) {
      if (!emptyEl) {
        emptyEl = document.createElement('p');
        emptyEl.className = 'muted search-empty-msg';
        emptyEl.textContent = '一致する候補が見つかりません。';
        container.appendChild(emptyEl);
      }
      emptyEl.hidden = false;
    } else if (emptyEl) {
      emptyEl.hidden = true;
    }
  }

  function applySettingsAttrFilter() {
    applyFilteredRows('#settings-attr-list', settingsAttrQuery);
  }

  function applyLiveAttrFilter() {
    applyFilteredRows('#live-attr-list', liveAttrQuery);
  }

  function applyLiveRestFilter() {
    applyFilteredRows('#live-rest-list', liveRestQuery);
  }

  function applyMapOriginValue(val) {
    mapTapMode = 'dest';
    if (val.startsWith('area:')) {
      const areaId = val.slice(5);
      actions.setCurrentArea(areaId);
      showToast(`現在地を${areaNames[areaId] || areaId}に設定しました`);
    } else if (val.startsWith('attr:')) {
      const attrId = val.slice(5);
      const coord = ATTRACTION_COORDS[attrId];
      const attr = attractionsById.get(attrId);
      if (coord && attr) {
        const xy = latLngToMapXY(coord.lat, coord.lng);
        actions.setCurrentMapPosition({
          lat: coord.lat,
          lng: coord.lng,
          x: xy.x,
          y: xy.y,
          areaId: attr.area,
          source: 'pin',
          label: `${attr.name}付近`,
          accuracyM: null,
        });
        showToast(`現在地を${attr.name}付近に設定しました`);
      }
    } else if (val.startsWith('rest:')) {
      const restId = val.slice(5);
      const rest = getRestaurantById(restId);
      if (rest) {
        actions.moveToRestaurant(restId);
        showToast(`現在地を${rest.name}付近に設定しました`);
      }
    }
  }

  function applyMapDestValue(val) {
    if (val.startsWith('attr:')) {
      selectedMapAttrId = val.slice(5);
      selectedMapRestId = null;
      mapRouteMode = 'selected';
      renderMap(lastState, lastResult);
    } else if (val.startsWith('rest:')) {
      selectedMapRestId = val.slice(5);
      selectedMapAttrId = null;
      mapRouteMode = 'selected';
      renderMap(lastState, lastResult);
    }
  }

  function applySettingsRestSelection(restId) {
    const rest = restId ? getRestaurantById(restId) : null;
    if (!rest) return;
    const titleEl = document.getElementById('ev-title');
    const areaEl = document.getElementById('ev-area');
    const catEl = document.getElementById('ev-category');
    const modeEl = document.getElementById('ev-order-mode');
    if (titleEl) {
      const prevRest = RESTAURANTS.some((r) => r.name === titleEl.value.trim());
      if (!titleEl.value.trim() || prevRest) {
        titleEl.value = rest.name;
      }
    }
    if (areaEl) areaEl.value = rest.area;
    if (catEl) catEl.value = 'restaurant';
    if (modeEl) {
      modeEl.value = rest.mobileOrder
        ? 'mobile_order'
        : rest.prioritySeating
          ? 'priority_seating'
          : 'standby';
    }
  }

  function getPlanTokenDisplayName(tok) {
    if (isRestPlanToken(tok)) {
      return getRestaurantById(extractRestId(tok))?.name || tok;
    }
    return attractionsById.get(tok)?.name || tok;
  }

  function buildPlanAddAttrCandidates(state, rawQuery, targetName) {
    const plannedList = state?.settings?.plannedOrder || [];
    const plannedRank = new Map(plannedList.map((id, idx) => [id, idx + 1]));
    const matches = [];
    for (const a of attractions) {
      const areaLabel = areaNames[a.area] || a.area;
      const p = state?.settings?.priorities?.[a.id] ?? 'want';
      const pLabel = p === 'must' ? '必須' : p === 'skip' ? '不要' : '行けたら';
      const rank = plannedRank.get(a.id);
      const score = scoreSearchMatch(rawQuery, getAttrSearchKeywords(a), [areaLabel]);
      if (score >= 0) {
        matches.push({
          score,
          groupOrder: rank ? 2 : 0,
          value: a.id,
          label: a.name,
          icon: rank ? '✅' : '🎢',
          title: a.name,
          sub: `${areaLabel} ・ ${rank ? `計画済 #${rank}` : pLabel}`,
        });
      }
    }
    for (const r of RESTAURANTS) {
      const areaLabel = areaNames[r.area] || r.area;
      const tok = toRestPlanToken(r.id);
      const rank = plannedRank.get(tok);
      const tags = [r.mobileOrder ? 'MO' : '', r.prioritySeating ? 'PS' : ''].filter(Boolean).join('/');
      const score = scoreSearchMatch(rawQuery, getRestSearchKeywords(r), [areaLabel, tags, '食事', 'レストラン']);
      if (score >= 0) {
        matches.push({
          score,
          groupOrder: rank ? 3 : 1,
          value: tok,
          label: r.name,
          icon: rank ? '✅' : '🍽',
          title: r.name,
          sub: `${areaLabel} ・ ${rank ? `計画済 #${rank}` : `食事${tags ? ` (${tags})` : ''}`}`,
        });
      }
    }
    matches.sort((a, b) => a.score - b.score || a.groupOrder - b.groupOrder);
    return renderComboItemsHtml(targetName, matches, '一致する施設・お店が見つかりません');
  }

  function sameIdOrder(a = [], b = []) {
    return a.length === b.length && a.every((v, i) => v === b[i]);
  }

  function findNearestVisibleMapTarget(svgX, svgY, maxDist = 34) {
    const scheduledRestIds = new Set(
      (lastState?.fixedEvents || []).map((ev) => ev.restaurantId).filter(Boolean)
    );
    let best = null;
    let bestScore = Infinity;

    for (const a of attractions) {
      const coord = ATTRACTION_COORDS[a.id];
      if (!coord) continue;
      const xy = latLngToMapXY(coord.lat, coord.lng);
      const dist = Math.hypot(svgX - xy.x, svgY - xy.y);
      if (dist <= maxDist && dist - 3 < bestScore) {
        bestScore = dist - 3;
        best = { kind: 'attr', id: a.id, dist };
      }
    }

    for (const r of RESTAURANTS) {
      if (!showMapRestaurants && r.id !== selectedMapRestId && !scheduledRestIds.has(r.id)) continue;
      const coord = RESTAURANT_COORDS[r.id];
      if (!coord) continue;
      const xy = latLngToMapXY(coord.lat, coord.lng);
      const dist = Math.hypot(svgX - xy.x, svgY - xy.y);
      if (dist <= maxDist && dist < bestScore) {
        bestScore = dist;
        best = { kind: 'rest', id: r.id, dist };
      }
    }
    return best;
  }

  function renderMap(state, result) {
    const prevVp = document.getElementById('map-viewport');
    const savedScroll = prevVp ? { left: prevVp.scrollLeft, top: prevVp.scrollTop } : null;
    const isLive = Boolean(state.live.active);
    const activePos = isLive && state.live.currentPos ? state.live.currentPos : null;
    const baseCenter = AREA_CENTERS[result.startArea] || AREA_CENTERS.entrance;
    const userXY = activePos
      ? { x: activePos.x, y: activePos.y }
      : latLngToMapXY(baseCenter.lat, baseCenter.lng);
    const userLabel = activePos?.label || `${areaNames[result.startArea] || result.startArea}（エリア中心）`;
    const sourceLabel = activePos
      ? activePos.source === 'gps'
        ? `GPS${activePos.accuracyM ? ` ±${activePos.accuracyM}m` : ''}`
        : '地図ピン'
      : 'エリア中心';

    const selectedRest = selectedMapRestId ? getRestaurantById(selectedMapRestId) : null;
    if (!selectedRest && (!selectedMapAttrId || !attractionsById.has(selectedMapAttrId))) {
      selectedMapAttrId = result.top3[0]?.attr.id || attractions[0]?.id || null;
    }
    const selectedAttr = !selectedRest && selectedMapAttrId ? attractionsById.get(selectedMapAttrId) : null;

    const selectedTravel = selectedAttr
      ? calcPreciseTravel({
          fromPos: activePos,
          fromArea: result.startArea,
          toAttrId: selectedAttr.id,
          toArea: selectedAttr.area,
          distancesData,
        })
      : selectedRest
        ? calcPreciseTravel({
            fromPos: activePos,
            fromArea: result.startArea,
            toRestId: selectedRest.id,
            toArea: selectedRest.area,
            distancesData,
          })
        : null;

    const topRankMap = new Map();
    result.top3.forEach((item, idx) => {
      topRankMap.set(item.attr.id, idx + 1);
    });

    const mapRouteStops = [];
    const seenMapStopTokens = new Set();
    let orderIdx = 1;
    for (const item of result.timeline) {
      if (
        (item.kind === 'standby' || item.kind === 'acquired_dpa' || item.kind === 'proposed_dpa') &&
        item.attraction
      ) {
        const tok = item.attraction.id;
        if (!seenMapStopTokens.has(tok)) {
          seenMapStopTokens.add(tok);
          mapRouteStops.push({
            kind: 'attr',
            token: tok,
            id: item.attraction.id,
            name: item.attraction.name,
            shortLabel: ATTRACTION_COORDS[item.attraction.id]?.shortLabel || item.attraction.name,
            area: item.attraction.area,
            orderIdx,
          });
          orderIdx += 1;
        }
      } else if ((item.kind === 'planned_dining' || item.kind === 'fixed_event') && item.restaurant) {
        const tok = toRestPlanToken(item.restaurant.id);
        if (!seenMapStopTokens.has(tok)) {
          seenMapStopTokens.add(tok);
          mapRouteStops.push({
            kind: 'rest',
            token: tok,
            id: item.restaurant.id,
            name: item.restaurant.name,
            shortLabel:
              RESTAURANT_COORDS[item.restaurant.id]?.shortLabel ||
              item.restaurant.shortLabel ||
              item.restaurant.name,
            area: item.restaurant.area,
            orderIdx,
          });
          orderIdx += 1;
        }
      }
    }

    if (result.planStatus?.planMode === 'planned') {
      for (const tok of state.settings.plannedOrder || []) {
        if (isLive && (state.live.completedIds || []).includes(tok)) continue;
        if (seenMapStopTokens.has(tok)) continue;
        if (isRestPlanToken(tok)) {
          const rest = getRestaurantById(extractRestId(tok));
          if (!rest) continue;
          seenMapStopTokens.add(tok);
          mapRouteStops.push({
            kind: 'rest',
            token: tok,
            id: rest.id,
            name: rest.name,
            shortLabel: RESTAURANT_COORDS[rest.id]?.shortLabel || rest.shortLabel || rest.name,
            area: rest.area,
            orderIdx,
          });
          orderIdx += 1;
        } else {
          const attr = attractionsById.get(tok);
          if (!attr) continue;
          seenMapStopTokens.add(tok);
          mapRouteStops.push({
            kind: 'attr',
            token: tok,
            id: attr.id,
            name: attr.name,
            shortLabel: ATTRACTION_COORDS[attr.id]?.shortLabel || attr.name,
            area: attr.area,
            orderIdx,
          });
          orderIdx += 1;
        }
      }
    }

    const timelineAttrOrderMap = new Map();
    const timelineRestOrderMap = new Map();
    for (const stop of mapRouteStops) {
      if (stop.kind === 'attr') timelineAttrOrderMap.set(stop.id, stop.orderIdx);
      else timelineRestOrderMap.set(stop.id, stop.orderIdx);
    }
    const showRouteStep = mapRouteMode === 'timeline' || result.planStatus?.planMode === 'planned';

    // 二重線の舗装歩道ネットワーク
    const junctionXY = new Map();
    for (const [id, node] of Object.entries(JUNCTION_NODES)) {
      junctionXY.set(id, latLngToMapXY(node.lat, node.lng));
    }
    const walkwayBaseLines = WALKWAY_EDGES.map(([u, v]) => {
      const pu = junctionXY.get(u);
      const pv = junctionXY.get(v);
      if (!pu || !pv) return '';
      return `<line x1="${pu.x}" y1="${pu.y}" x2="${pv.x}" y2="${pv.y}" stroke="#cbbba6" stroke-width="6.5" stroke-linecap="round" />`;
    }).join('');
    const walkwayTopLines = WALKWAY_EDGES.map(([u, v]) => {
      const pu = junctionXY.get(u);
      const pv = junctionXY.get(v);
      if (!pu || !pv) return '';
      return `<line x1="${pu.x}" y1="${pu.y}" x2="${pv.x}" y2="${pv.y}" stroke="#fffdf8" stroke-width="4" stroke-linecap="round" />`;
    }).join('');

    const bridgesSvg = (MAP_DECOR.bridges || [])
      .map(
        (b) => `
          <line x1="${b.x1}" y1="${b.y1}" x2="${b.x2}" y2="${b.y2}" stroke="#92400e" stroke-width="7.5" stroke-linecap="round" />
          <line x1="${b.x1}" y1="${b.y1}" x2="${b.x2}" y2="${b.y2}" stroke="#fde68a" stroke-width="4.5" stroke-linecap="round" />
        `
      )
      .join('');

    const treesSvg = (MAP_DECOR.trees || [])
      .map(
        ([tx, ty, tr]) => `
          <g transform="translate(${tx}, ${ty})" pointer-events="none">
            <circle cx="1" cy="2" r="${tr}" fill="rgba(20,83,45,0.2)" />
            <circle cx="0" cy="0" r="${tr}" fill="#4ade80" stroke="#16a34a" stroke-width="0.9" />
            <circle cx="${-tr * 0.3}" cy="${-tr * 0.25}" r="${tr * 0.48}" fill="#86efac" opacity="0.8" />
          </g>
        `
      )
      .join('');

    // ルート線＋中間コールアウトバッジ
    let routeSvg = '';
    if (mapRouteMode === 'timeline' && mapRouteStops.length > 0) {
      let fromPos = activePos;
      let fromAttrId = null;
      let fromRestId = null;
      let fromArea = result.startArea;
      const segs = [];
      for (const stop of mapRouteStops) {
        const tr = calcPreciseTravel({
          fromPos,
          fromAttrId,
          fromRestId,
          fromArea,
          toAttrId: stop.kind === 'attr' ? stop.id : null,
          toRestId: stop.kind === 'rest' ? stop.id : null,
          toArea: stop.area,
          distancesData,
        });
        if (Array.isArray(tr?.routePoints) && tr.routePoints.length >= 2) {
          const ptsStr = tr.routePoints.map((p) => `${p.x},${p.y}`).join(' ');
          segs.push(`<polyline points="${ptsStr}" class="route-line-bg" /><polyline points="${ptsStr}" class="route-line-timeline" />`);
        }
        fromPos = null;
        fromAttrId = stop.kind === 'attr' ? stop.id : null;
        fromRestId = stop.kind === 'rest' ? stop.id : null;
        fromArea = stop.area;
      }
      routeSvg = segs.join('');
    } else if (selectedTravel?.routePoints && selectedTravel.routePoints.length >= 2) {
      const ptsStr = selectedTravel.routePoints.map((p) => `${p.x},${p.y}`).join(' ');
      const mid = getRouteMidpoint(selectedTravel.routePoints);
      const badgeLabel = `徒歩${selectedTravel.walkMin}分 · ${selectedTravel.distanceM ?? '-'}m`;
      const pillW = Math.max(82, badgeLabel.length * 7.2 + 16);
      const midX = mid ? Math.max(pillW / 2 + 8, Math.min(VIEWBOX.width - pillW / 2 - 8, mid.x)) : 0;
      const midY = mid ? Math.max(20, Math.min(VIEWBOX.height - 20, mid.y)) : 0;
      routeSvg = `
        <polyline points="${ptsStr}" class="route-line-bg" filter="url(#route-glow)" />
        <polyline points="${ptsStr}" class="route-line" />
        ${
          mid
            ? `
              <g transform="translate(${midX}, ${midY})" pointer-events="none" filter="url(#pill-shadow)">
                <rect x="${-pillW / 2}" y="-11" width="${pillW}" height="20" rx="10" fill="#0e7490" stroke="#ffffff" stroke-width="1.5" />
                <text x="0" y="2.5" text-anchor="middle" font-size="9.5" font-weight="800" fill="#ffffff">${escapeHtml(badgeLabel)}</text>
              </g>
            `
            : ''
        }
      `;
    }

    // 19アトラクションピン＋重なり防止オフセットラベル
    const attrPinsSvg = attractions
      .map((attr) => {
        const coord = ATTRACTION_COORDS[attr.id];
        if (!coord) return '';
        const xy = latLngToMapXY(coord.lat, coord.lng);
        const priority = state.settings.priorities[attr.id] ?? 'want';
        const isDone = isLive && state.live.completedIds.includes(attr.id);
        const status = isLive ? state.live.statusOverrides[attr.id] ?? 'open' : 'open';
        const isSelected = attr.id === selectedMapAttrId;
        const topRank = topRankMap.get(attr.id);
        const tlOrder = timelineAttrOrderMap.get(attr.id);

        let fill = '#0e7490'; // want
        if (status === 'suspended') fill = '#d97706';
        else if (status === 'closed') fill = '#94a3b8';
        else if (isDone) fill = '#059669';
        else if (priority === 'must') fill = '#dc2626';
        else if (priority === 'skip') fill = '#cbd5e1';

        const r = isSelected ? 12 : topRank || (showRouteStep && tlOrder) ? 10.5 : priority === 'skip' ? 7.5 : 9.5;
        const stroke = isSelected ? '#0f172a' : '#ffffff';
        const strokeW = isSelected ? 2.8 : 2;

        let badgeText = '';
        if (showRouteStep && tlOrder) badgeText = String(tlOrder);
        else if (topRank) badgeText = String(topRank);
        else if (isDone) badgeText = '✓';
        else if (status === 'suspended') badgeText = '!';

        const showLabel =
          showAllMapLabels ||
          isSelected ||
          Boolean(topRank) ||
          (showRouteStep && Boolean(tlOrder)) ||
          (priority === 'must' && !isDone);

        const waitInfo = getWaitInfo(attr, result.startMin, state, true, result.calibration);
        const labelText = `${coord.shortLabel} ${status === 'open' ? `${waitInfo.effectiveWait}分` : status === 'suspended' ? '休止' : '終了'}`;
        const pillW = Math.max(58, labelText.length * 7.6 + 12);
        const rawLx = xy.x + (coord.labelDx ?? 0);
        const rawLy = xy.y + (coord.labelDy ?? -18);
        const lx = Math.max(pillW / 2 + 6, Math.min(VIEWBOX.width - pillW / 2 - 6, rawLx));
        const ly = Math.max(14, Math.min(VIEWBOX.height - 14, rawLy));

        return `
          <g class="attr-pin ${isSelected ? 'is-selected' : ''}" data-action="select-map-attr" data-attr-id="${escapeHtml(attr.id)}">
            <circle cx="${xy.x}" cy="${xy.y}" r="20" fill="transparent" />
            ${isSelected ? `<circle cx="${xy.x}" cy="${xy.y}" r="16.5" fill="rgba(14,116,144,0.22)" stroke="#0e7490" stroke-width="1" stroke-dasharray="3 2" />` : ''}
            ${
              showLabel
                ? `<line x1="${xy.x}" y1="${xy.y}" x2="${lx}" y2="${ly}" stroke="rgba(15,41,66,0.45)" stroke-width="1" />`
                : ''
            }
            <circle cx="${xy.x}" cy="${xy.y}" r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${strokeW}" filter="url(#pin-shadow)" />
            ${
              badgeText
                ? `<text x="${xy.x}" y="${xy.y + 3.2}" text-anchor="middle" font-size="9" font-weight="800" fill="#ffffff">${badgeText}</text>`
                : ''
            }
            ${
              showLabel
                ? `
                  <g transform="translate(${lx}, ${ly})" filter="url(#pill-shadow)">
                    <rect x="${-pillW / 2}" y="-7.5" width="${pillW}" height="15" rx="7.5" fill="${isSelected ? '#0f2942' : 'rgba(255,255,255,0.95)'}" stroke="${isSelected ? '#38bdf8' : fill}" stroke-width="1.1" />
                    <text x="0" y="3" text-anchor="middle" font-size="8.2" font-weight="800" fill="${isSelected ? '#ffffff' : '#0f172a'}">
                      ${escapeHtml(labelText)}
                    </text>
                  </g>
                `
                : ''
            }
          </g>
        `;
      })
      .join('');

    const accuracyCircleSvg =
      activePos?.source === 'gps' && activePos.accuracyM
        ? `<circle cx="${userXY.x}" cy="${userXY.y}" r="${Math.min(45, Math.max(10, Math.round(activePos.accuracyM * 0.44)))}" fill="rgba(37,99,235,0.12)" stroke="rgba(37,99,235,0.45)" stroke-width="1.2" />`
        : '';

    const scheduledRestIds = new Set(
      (state.fixedEvents || []).map((ev) => ev.restaurantId).filter(Boolean)
    );
    const plannedRestIds = new Set(
      (state.settings.plannedOrder || []).filter(isRestPlanToken).map(extractRestId)
    );
    const restPinsSvg = RESTAURANTS.map((rest) => {
      const coord = RESTAURANT_COORDS[rest.id];
      if (!coord) return '';
      const isSelected = rest.id === selectedMapRestId;
      const restOrder = timelineRestOrderMap.get(rest.id);
      const hasStepBadge = Boolean(showRouteStep && restOrder);
      const isScheduled =
        scheduledRestIds.has(rest.id) || plannedRestIds.has(rest.id) || Boolean(restOrder);
      if (!showMapRestaurants && !isSelected && !isScheduled) return '';

      const xy = latLngToMapXY(coord.lat, coord.lng);
      const restStatus = isLive ? state.live.restaurantStatusOverrides?.[rest.id] ?? 'open' : 'open';
      const fill = restStatus === 'closed' ? '#94a3b8' : isSelected ? '#0f2942' : '#ea580c';
      const r = isSelected ? 11.5 : hasStepBadge ? 10.5 : isScheduled ? 9.5 : 8.5;
      const stroke = isSelected ? '#38bdf8' : '#ffffff';
      const strokeW = isSelected ? 2.6 : 1.8;
      const waitInfo = getRestaurantWaitInfo(rest, result.startMin, state, {
        orderMode: 'standby',
        isNearTerm: true,
        calibration: result.calibration,
      });
      const showLabel = isSelected || isScheduled || hasStepBadge || showAllMapLabels;
      const labelPrefix = hasStepBadge ? `🍽#${restOrder} ` : '';
      const labelText = `${labelPrefix}${coord.shortLabel} ${restStatus === 'open' ? `${waitInfo.standbyWait}分` : '終了'}`;
      const pillW = Math.max(58, labelText.length * 7.4 + 12);
      const lx = Math.max(pillW / 2 + 6, Math.min(VIEWBOX.width - pillW / 2 - 6, xy.x + (coord.labelDx ?? 0)));
      const ly = Math.max(14, Math.min(VIEWBOX.height - 14, xy.y + (coord.labelDy ?? 17)));

      return `
        <g class="rest-pin ${isSelected ? 'is-selected' : ''}" data-action="select-map-rest" data-rest-id="${escapeHtml(rest.id)}">
          <circle cx="${xy.x}" cy="${xy.y}" r="17" fill="transparent" />
          ${isSelected ? `<circle cx="${xy.x}" cy="${xy.y}" r="15.5" fill="rgba(234,88,12,0.22)" stroke="#ea580c" stroke-width="1" stroke-dasharray="3 2" />` : ''}
          ${showLabel ? `<line x1="${xy.x}" y1="${xy.y}" x2="${lx}" y2="${ly}" stroke="rgba(124,45,18,0.45)" stroke-width="1" />` : ''}
          <circle cx="${xy.x}" cy="${xy.y}" r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${strokeW}" filter="url(#pin-shadow)" />
          <text x="${xy.x}" y="${xy.y + (hasStepBadge ? 3.2 : 3)}" text-anchor="middle" font-size="${hasStepBadge ? '9' : '8'}" font-weight="800" fill="#ffffff">${hasStepBadge ? restOrder : '🍽'}</text>
          ${
            showLabel
              ? `
                <g transform="translate(${lx}, ${ly})" filter="url(#pill-shadow)">
                  <rect x="${-pillW / 2}" y="-7.5" width="${pillW}" height="15" rx="7.5" fill="${isSelected ? '#0f2942' : 'rgba(255,247,237,0.96)'}" stroke="${isSelected ? '#38bdf8' : '#ea580c'}" stroke-width="1.1" />
                  <text x="0" y="3" text-anchor="middle" font-size="8" font-weight="800" fill="${isSelected ? '#ffffff' : '#7c2d12'}">
                    ${escapeHtml(labelText)}
                  </text>
                </g>
              `
              : ''
          }
        </g>
      `;
    }).join('');

    const svgHtml = `
      <svg
        id="park-svg"
        class="park-svg"
        viewBox="0 0 ${VIEWBOX.width} ${VIEWBOX.height}"
        style="width: ${(mapZoom * 100).toFixed(1)}%;"
        role="img"
        aria-label="東京ディズニーシー園内マップ"
      >
        <defs>
          <linearGradient id="ocean-grad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#bae6fd" />
            <stop offset="100%" stop-color="#7dd3fc" />
          </linearGradient>
          <linearGradient id="water-grad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#7dd3fc" />
            <stop offset="100%" stop-color="#38bdf8" />
          </linearGradient>
          <linearGradient id="land-grad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#f5f9ef" />
            <stop offset="100%" stop-color="#edf2e6" />
          </linearGradient>
          <linearGradient id="volcano-grad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#57534e" />
            <stop offset="100%" stop-color="#78716c" />
          </linearGradient>
          <radialGradient id="sphere-grad" cx="35%" cy="30%" r="70%">
            <stop offset="0%" stop-color="#e0f2fe" />
            <stop offset="55%" stop-color="#0284c7" />
            <stop offset="100%" stop-color="#0c4a6e" />
          </radialGradient>
          <pattern id="sea-waves" width="28" height="16" patternUnits="userSpaceOnUse">
            <path d="M 0 8 Q 7 4 14 8 T 28 8" fill="none" stroke="rgba(255,255,255,0.32)" stroke-width="1.1" />
          </pattern>
          <filter id="land-shadow" x="-10%" y="-10%" width="120%" height="120%">
            <feDropShadow dx="0" dy="3" stdDeviation="4" flood-color="#0c4a6e" flood-opacity="0.22" />
          </filter>
          <filter id="pin-shadow" x="-40%" y="-40%" width="180%" height="180%">
            <feDropShadow dx="0" dy="1.5" stdDeviation="1.6" flood-color="#0f172a" flood-opacity="0.35" />
          </filter>
          <filter id="pill-shadow" x="-20%" y="-30%" width="140%" height="160%">
            <feDropShadow dx="0" dy="1" stdDeviation="1.5" flood-color="#0f172a" flood-opacity="0.22" />
          </filter>
          <filter id="route-glow" x="-20%" y="-20%" width="140%" height="140%">
            <feDropShadow dx="0" dy="0" stdDeviation="2.5" flood-color="#0e7490" flood-opacity="0.35" />
          </filter>
        </defs>

        <!-- 東京湾・海域背景 -->
        <rect x="0" y="0" width="${VIEWBOX.width}" height="${VIEWBOX.height}" fill="url(#ocean-grad)" />
        <rect x="0" y="0" width="${VIEWBOX.width}" height="${VIEWBOX.height}" fill="url(#sea-waves)" />

        <!-- パーク半島シルエッット -->
        <path d="${MAP_DECOR.parkLandPath}" fill="url(#land-grad)" stroke="#fef3c7" stroke-width="5" filter="url(#land-shadow)" />

        <!-- エリアゾーン（有機的曲線） -->
        ${MAP_DECOR.areaZones
          .map(
            (z) => `
              <path d="${z.path}" fill="${z.fill}" stroke="${z.stroke}" stroke-width="1.4" opacity="0.92" />
            `
          )
          .join('')}

        <!-- 植栽・ジャングル・森 -->
        ${treesSvg}

        <!-- 園内水域（ハーバー・川・泉） -->
        ${MAP_DECOR.waters
          .map(
            (d) => `<path d="${d}" fill="url(#water-grad)" stroke="#e0f2fe" stroke-width="2" />`
          )
          .join('')}

        <!-- 舗装歩道ネットワーク＆橋 -->
        <g pointer-events="none">
          ${walkwayBaseLines}
          ${walkwayTopLines}
          ${bridgesSvg}
        </g>

        <!-- ランドマークイラスト -->
        ${renderLandmarksSvg(MAP_DECOR.landmarks)}

        <!-- エリア名ラベル（白縁取り） -->
        <g pointer-events="none">
          ${MAP_DECOR.areaZones
            .map(
              (z) => `
                <text x="${z.labelPos.x}" y="${z.labelPos.y}" text-anchor="middle" class="map-area-label">
                  ${escapeHtml(z.label)}
                </text>
              `
            )
            .join('')}
        </g>

        <!-- 方位磁針（投影角15°反映）＆200m縮尺バー -->
        <g transform="translate(36, 48)" pointer-events="none" opacity="0.88">
          <circle r="17" fill="rgba(255,255,255,0.88)" stroke="#94a3b8" stroke-width="1.2" />
          <g transform="rotate(15)">
            <polygon points="0,-13 -4,0 4,0" fill="#dc2626" />
            <polygon points="0,13 -4,0 4,0" fill="#64748b" />
            <text x="0" y="-15" text-anchor="middle" font-size="8" font-weight="800" fill="#0f2942">N</text>
          </g>
        </g>
        <g transform="translate(22, 636)" pointer-events="none" opacity="0.88">
          <rect x="-4" y="-12" width="96" height="18" rx="4" fill="rgba(255,255,255,0.85)" />
          <path d="M 4 0 L 4 3 L 92 3 L 92 0" fill="none" stroke="#0f2942" stroke-width="1.8" />
          <text x="48" y="-3" text-anchor="middle" font-size="8" font-weight="700" fill="#0f2942">200m</text>
        </g>

        <!-- 最短ルート線＆ETAバッジ -->
        ${routeSvg}

        <!-- レストランピン -->
        ${restPinsSvg}

        <!-- 19アトラクションピン -->
        ${attrPinsSvg}

        <!-- 現在地マーカー -->
        <g pointer-events="none">
          ${accuracyCircleSvg}
          <circle cx="${userXY.x}" cy="${userXY.y}" r="12" class="user-pulse" />
          <circle cx="${userXY.x}" cy="${userXY.y}" r="8" fill="#2563eb" stroke="#ffffff" stroke-width="2.6" filter="url(#pin-shadow)" />
          <circle cx="${userXY.x}" cy="${userXY.y}" r="2.6" fill="#ffffff" />
          <g transform="translate(${Math.max(24, Math.min(VIEWBOX.width - 24, userXY.x))}, ${Math.max(14, userXY.y - 18)})" filter="url(#pill-shadow)">
            <rect x="-18" y="-7" width="36" height="13" rx="6.5" fill="#2563eb" stroke="#ffffff" stroke-width="1" />
            <text x="0" y="2.2" text-anchor="middle" font-size="7.2" font-weight="800" fill="#ffffff">現在地</text>
          </g>
        </g>
      </svg>
    `;

    // 現在地から近い希望アトラクション（徒歩時間順 Top 4）
    const nearbyItems = attractions
      .filter((a) => {
        const p = state.settings.priorities[a.id] ?? 'want';
        if (p === 'skip') return false;
        if (isLive && state.live.completedIds.includes(a.id)) return false;
        const st = isLive ? state.live.statusOverrides?.[a.id] ?? 'open' : 'open';
        return st === 'open';
      })
      .map((a) => {
        const tr = calcPreciseTravel({
          fromPos: activePos,
          fromArea: result.startArea,
          toAttrId: a.id,
          toArea: a.area,
          distancesData,
        });
        const wi = getWaitInfo(a, result.startMin + tr.walkMin, state, true, result.calibration);
        return { attr: a, travel: tr, waitInfo: wi };
      })
      .sort((x, y) => x.travel.walkMin - y.travel.walkMin || x.waitInfo.effectiveWait - y.waitInfo.effectiveWait)
      .slice(0, 4);

    let selectedDetailHtml = '';
    if (selectedAttr && selectedTravel) {
      const waitInfo = getWaitInfo(
        selectedAttr,
        result.startMin + selectedTravel.walkMin,
        state,
        true,
        result.calibration
      );
      const viaLabels = (selectedTravel.viaAreas || [])
        .map((id) => areaNames[id] || id)
        .filter((v, idx, arr) => arr.indexOf(v) === idx)
        .join(' → ');
      const stats = getAttractionStats(selectedAttr.id);

      selectedDetailHtml = `
        <div class="card">
          <div class="rec-header">
            <div class="rec-title-wrap">
              <h2 class="card-title" style="margin-bottom:2px;">${escapeHtml(selectedAttr.name)}</h2>
              <div class="muted">${escapeHtml(areaNames[selectedAttr.area] || selectedAttr.area)}</div>
            </div>
            <span class="badge badge-want">
              徒歩${selectedTravel.walkMin}分${selectedTravel.distanceM ? ` (${selectedTravel.distanceM}m)` : ''}
            </span>
          </div>
          <div class="rec-metrics">
            <span class="metric-pill is-wait">待ち ${waitInfo.effectiveWait}分${waitInfo.isLiveOverride ? '（実測）' : '（予測）'}</span>
            ${stats.dpaAvgSellout ? `<span class="badge badge-dpa">DPA平均完売 ${escapeHtml(stats.dpaAvgSellout)}</span>` : ''}
          </div>
          ${viaLabels ? `<div class="muted" style="margin-bottom:8px;">推奨経路: ${escapeHtml(viaLabels)}</div>` : ''}
          <div class="rec-actions">
            <button type="button" class="btn btn-sm btn-success" data-action="map-complete-here" data-attr-id="${escapeHtml(selectedAttr.id)}">
              体験済み＆ここへ移動
            </button>
            <button type="button" class="btn btn-sm btn-secondary" data-action="map-move-here" data-attr-id="${escapeHtml(selectedAttr.id)}">
              現在地をここにする
            </button>
          </div>
        </div>
      `;
    } else if (selectedRest && selectedTravel) {
      const arrivalMin = result.startMin + selectedTravel.walkMin;
      const restWaitInfo = getRestaurantWaitInfo(selectedRest, arrivalMin, state, {
        orderMode: 'standby',
        isNearTerm: true,
        calibration: result.calibration,
      });
      const moWaitInfo = selectedRest.mobileOrder
        ? getRestaurantWaitInfo(selectedRest, arrivalMin, state, {
            orderMode: 'mobile_order',
            isNearTerm: true,
            calibration: result.calibration,
          })
        : null;
      const psWaitInfo = selectedRest.prioritySeating
        ? getRestaurantWaitInfo(selectedRest, arrivalMin, state, {
            orderMode: 'priority_seating',
            isNearTerm: true,
            calibration: result.calibration,
          })
        : null;
      const restStatus = isLive ? state.live.restaurantStatusOverrides?.[selectedRest.id] ?? 'open' : 'open';
      const serviceLabels = {
        counter: 'カウンター',
        buffeteria: 'バフェテリア',
        table: 'テーブルサービス',
      };
      const serviceLabel = serviceLabels[selectedRest.serviceType] || 'レストラン';
      const viaLabels = (selectedTravel.viaAreas || [])
        .map((id) => areaNames[id] || id)
        .filter((v, idx, arr) => arr.indexOf(v) === idx)
        .join(' → ');
      const restStatusText =
        restStatus === 'closed'
          ? '案内終了'
          : `スタンバイ ${restWaitInfo.standbyWait}分${restWaitInfo.isLiveOverride ? '（実測）' : '（予測）'}`;

      selectedDetailHtml = `
        <div class="card">
          <div class="rec-header">
            <div class="rec-title-wrap">
              <h2 class="card-title" style="margin-bottom:2px;">🍽 ${escapeHtml(selectedRest.name)}</h2>
              <div class="muted">${escapeHtml(areaNames[selectedRest.area] || selectedRest.area)} ・ ${escapeHtml(serviceLabel)} ・ 食事目安${selectedRest.mealDurationMin}分</div>
            </div>
            <span class="badge badge-want">
              徒歩${selectedTravel.walkMin}分${selectedTravel.distanceM ? ` (${selectedTravel.distanceM}m)` : ''}
            </span>
          </div>
          <div class="rec-metrics">
            <span class="metric-pill ${restStatus === 'closed' ? '' : 'is-wait'}">${escapeHtml(restStatusText)}</span>
            ${moWaitInfo ? `<span class="badge badge-live">📱 MO最速 ${moWaitInfo.effectiveWait}分</span>` : ''}
            ${psWaitInfo ? `<span class="badge badge-dpa">🎟 PS予約枠 ${psWaitInfo.effectiveWait}分</span>` : ''}
          </div>
          ${viaLabels ? `<div class="muted" style="margin-bottom:8px;">推奨経路: ${escapeHtml(viaLabels)}</div>` : ''}
          <div class="rec-actions">
            <button type="button" class="btn btn-sm btn-teal" data-action="map-add-rest-plan" data-rest-id="${escapeHtml(selectedRest.id)}">
              📋 巡回順に追加
            </button>
            <button type="button" class="btn btn-sm btn-secondary" data-action="map-add-rest" data-rest-id="${escapeHtml(selectedRest.id)}">
              🍽 時間指定で追加
            </button>
            <button type="button" class="btn btn-sm btn-secondary" data-action="map-move-rest" data-rest-id="${escapeHtml(selectedRest.id)}">
              現在地をここにする
            </button>
          </div>
        </div>
      `;
    }

    const selectedDestLabel = selectedRest ? selectedRest.name : selectedAttr ? selectedAttr.name : '';
    const routeListCardHtml =
      mapRouteStops.length > 0
        ? `
          <div class="card">
            <div class="section-heading" style="margin-top:0;">
              <span>${result.planStatus?.planMode === 'planned' ? '📋 事前設定の巡回順' : '✨ 推奨巡回順'} (${mapRouteStops.length}件)</span>
              <button type="button" class="btn btn-sm btn-secondary" data-action="toggle-map-route-mode">
                ${mapRouteMode === 'timeline' ? '選択ルート表示' : '順路を線で結ぶ'}
              </button>
            </div>
            <div class="nearby-list">
              ${mapRouteStops
                .map((st) => {
                  const isRest = st.kind === 'rest';
                  const isCurSel =
                    (st.kind === 'attr' && selectedMapAttrId === st.id) ||
                    (isRest && selectedMapRestId === st.id);
                  const tr = calcPreciseTravel({
                    fromPos: activePos,
                    fromArea: result.startArea,
                    toAttrId: isRest ? null : st.id,
                    toRestId: isRest ? st.id : null,
                    toArea: st.area,
                    distancesData,
                  });
                  let waitStr = '';
                  if (isRest) {
                    const rest = getRestaurantById(st.id);
                    const rSt = isLive ? state.live.restaurantStatusOverrides?.[st.id] ?? 'open' : 'open';
                    if (rSt === 'closed') {
                      waitStr = '案内終了';
                    } else if (rest) {
                      const mode = state.settings.plannedRestModes?.[st.id] || getDefaultRestOrderMode(rest);
                      const wi = getRestaurantWaitInfo(rest, result.startMin + tr.walkMin, state, {
                        orderMode: mode,
                        isNearTerm: true,
                        calibration: result.calibration,
                      });
                      waitStr = `待ち約${wi.effectiveWait}分`;
                    }
                  } else {
                    const attr = attractionsById.get(st.id);
                    const aSt = isLive ? state.live.statusOverrides?.[st.id] ?? 'open' : 'open';
                    if (aSt === 'suspended') {
                      waitStr = 'シス調';
                    } else if (aSt === 'closed') {
                      waitStr = '案内終了';
                    } else if (attr) {
                      const wi = getWaitInfo(attr, result.startMin + tr.walkMin, state, true, result.calibration);
                      waitStr = `待ち ${wi.effectiveWait}分`;
                    }
                  }
                  const areaLabel = areaNames[st.area] || st.area;
                  return `
                    <button
                      type="button"
                      class="nearby-item map-route-row-item ${isRest ? 'is-rest' : ''} ${isCurSel ? 'is-selected' : ''}"
                      data-action="${isRest ? 'select-map-rest' : 'select-map-attr'}"
                      data-${isRest ? 'rest' : 'attr'}-id="${escapeHtml(st.id)}"
                    >
                      <div class="map-route-row-left">
                        <span class="plan-order-num ${isRest ? 'is-rest' : ''}">${st.orderIdx}</span>
                        <div class="list-item-main">
                          <div class="list-item-title">${isRest ? '🍽 ' : '🎢 '}${escapeHtml(st.name)}</div>
                          <div class="list-item-sub">${escapeHtml(waitStr)}${waitStr ? ' ・ ' : ''}${escapeHtml(areaLabel)}</div>
                        </div>
                      </div>
                      <span class="badge badge-want">徒歩${tr.walkMin}分 (${tr.distanceM ?? '-'}m)</span>
                    </button>
                  `;
                })
                .join('')}
            </div>
          </div>
        `
        : '';

    els.panels.map.innerHTML = `
      <div class="card map-toolbar">
        <div class="map-route-picker">
          <div class="map-route-row">
            <span class="map-route-tag is-origin">📍 現在地</span>
            <div class="combo-wrap">
              <input
                type="search"
                id="map-origin-input"
                class="input combo-input"
                value="${escapeHtml(userLabel)}"
                data-selected-label="${escapeHtml(userLabel)}"
                placeholder="現在地を入力（例：ソアリン・ザンビ）"
                autocomplete="off"
                aria-label="現在地を名前で検索"
              />
              <button type="button" class="combo-clear-btn" data-action="clear-combo" data-input-id="map-origin-input" aria-label="現在地検索をクリア">✕</button>
              <div class="combo-menu" id="map-origin-menu" hidden></div>
            </div>
            <button type="button" class="btn btn-sm btn-primary map-gps-btn" data-action="request-gps">
              📍 GPS
            </button>
          </div>
          <div class="map-route-row">
            <span class="map-route-tag is-dest">🎯 行先</span>
            <div class="combo-wrap">
              <input
                type="search"
                id="map-dest-input"
                class="input combo-input"
                value="${escapeHtml(selectedDestLabel)}"
                data-selected-label="${escapeHtml(selectedDestLabel)}"
                placeholder="行先を入力（例：アナ雪・アレンデール）"
                autocomplete="off"
                aria-label="行先を名前で検索"
              />
              <button type="button" class="combo-clear-btn" data-action="clear-combo" data-input-id="map-dest-input" aria-label="行先検索をクリア">✕</button>
              <div class="combo-menu" id="map-dest-menu" hidden></div>
            </div>
            <button type="button" class="btn btn-sm btn-secondary map-mode-pill" data-action="toggle-map-route-mode">
              ${mapRouteMode === 'timeline' ? '選択ルート' : '巡回順ルート'}
            </button>
          </div>
        </div>
        <div class="segmented segmented-2 map-tap-mode-bar" role="group" aria-label="地図タップ時の動作">
          <button type="button" class="seg-btn ${mapTapMode === 'dest' ? 'is-active is-want' : ''}" data-action="set-map-tap-mode" data-tap-mode="dest">🎯 地図タップで行先を選ぶ</button>
          <button type="button" class="seg-btn ${mapTapMode === 'origin' ? 'is-active is-origin-mode' : ''}" data-action="set-map-tap-mode" data-tap-mode="origin">📍 地図タップで現在地を置く</button>
        </div>
        <div class="map-toolbar-meta">
          <span class="badge badge-live">${escapeHtml(sourceLabel)}</span>
          <span class="muted">${mapTapMode === 'origin' ? '地図上をタップすると現在地を置けます' : '指で地図をスクロール＆ピンやリストで行先指定'}</span>
          ${activePos ? `<button type="button" class="btn btn-sm btn-secondary" style="margin-left:auto;min-height:26px;padding:2px 8px;font-size:0.72rem;" data-action="clear-map-pin">ピン解除</button>` : ''}
        </div>
        ${gpsStatusMsg ? `<div class="map-notice">${escapeHtml(gpsStatusMsg)}</div>` : ''}
      </div>

      <div class="card map-card ${mapTapMode === 'origin' ? 'is-picking-origin' : ''}">
        ${
          mapTapMode === 'origin'
            ? `
              <div class="map-origin-banner">
                <span>📍 地図上の現在地をタップしてください（施設ピンもOK）</span>
                <button type="button" class="btn btn-sm btn-secondary" data-action="set-map-tap-mode" data-tap-mode="dest">戻る</button>
              </div>
            `
            : ''
        }
        <div class="map-canvas-wrap">
          <div class="map-top-overlay">
            <button
              type="button"
              class="map-overlay-chip ${showAllMapLabels ? 'is-active' : ''}"
              data-action="toggle-map-labels"
            >
              🏷 全待ち時間 ${showAllMapLabels ? 'ON' : 'OFF'}
            </button>
            <button
              type="button"
              class="map-overlay-chip ${showMapRestaurants ? 'is-active' : ''}"
              data-action="toggle-map-restaurants"
            >
              🍽 食事ピン ${showMapRestaurants ? 'ON' : 'OFF'}
            </button>
          </div>
          <div class="map-viewport" id="map-viewport">
            ${svgHtml}
          </div>
          <div class="map-zoom-controls">
            <button type="button" class="map-zoom-btn" data-action="map-center-user" aria-label="現在地を中心に表示">🎯</button>
            <button type="button" class="map-zoom-btn" data-action="map-zoom-in" aria-label="拡大">＋</button>
            <button type="button" class="map-zoom-btn" data-action="map-zoom-out" aria-label="縮小">－</button>
            <button type="button" class="map-zoom-btn" data-action="map-zoom-reset" aria-label="標準倍率">${mapZoom <= 1.02 ? '1x' : `${mapZoom.toFixed(1)}x`}</button>
          </div>
        </div>
        <div class="map-legend">
          <span class="legend-item"><span class="legend-dot" style="background:#2563eb;"></span>現在地</span>
          <span class="legend-item"><span class="legend-dot" style="background:#dc2626;"></span>必須</span>
          <span class="legend-item"><span class="legend-dot" style="background:#0e7490;"></span>行けたら</span>
          <span class="legend-item"><span class="legend-dot" style="background:#ea580c;"></span>食事</span>
          <span class="legend-item"><span class="legend-dot" style="background:#059669;"></span>体験済</span>
          <span class="legend-item"><span class="legend-dot" style="background:#d97706;"></span>シス調</span>
        </div>
      </div>

      ${selectedDetailHtml}

      ${routeListCardHtml}

      <div class="card">
        <h2 class="card-title">現在地から近い希望アトラクション</h2>
        <div class="nearby-list">
          ${
            nearbyItems.length === 0
              ? '<p class="muted" style="margin:0;">未体験の希望アトラクションがありません。</p>'
              : nearbyItems
                  .map(
                    ({ attr, travel, waitInfo }) => `
                      <button
                        type="button"
                        class="nearby-item ${attr.id === selectedMapAttrId ? 'is-selected' : ''}"
                        data-action="select-map-attr"
                        data-attr-id="${escapeHtml(attr.id)}"
                      >
                        <div>
                          <div style="font-size:0.86rem; font-weight:700;">${escapeHtml(attr.name)}</div>
                          <div class="muted">待ち ${waitInfo.effectiveWait}分 ・ ${escapeHtml(areaNames[attr.area] || attr.area)}</div>
                        </div>
                        <span class="badge badge-want">徒歩${travel.walkMin}分 (${travel.distanceM ?? '-'}m)</span>
                      </button>
                    `
                  )
                  .join('')
          }
        </div>
      </div>
    `;

    if (savedScroll) {
      const nextVp = document.getElementById('map-viewport');
      if (nextVp) {
        nextVp.scrollLeft = savedScroll.left;
        nextVp.scrollTop = savedScroll.top;
      }
    }
  }

  function renderSettings(state) {
    const priorities = state.settings.priorities;
    let mustCount = 0;
    let wantCount = 0;
    let skipCount = 0;
    for (const a of attractions) {
      const p = priorities[a.id] ?? 'want';
      if (p === 'must') mustCount += 1;
      else if (p === 'skip') skipCount += 1;
      else wantCount += 1;
    }

    const groupedByArea = areaOrder
      .map((areaId) => {
        const list = attractions.filter((a) => a.area === areaId);
        if (list.length === 0) return '';
        return `
          <div class="area-group">
            <h3 class="area-group-title">${escapeHtml(areaNames[areaId])}</h3>
            ${list
              .map((attr) => {
                const p = priorities[attr.id] ?? 'want';
                const stats = getAttractionStats(attr.id);
                return `
                  <div class="attr-row" data-search-text="${escapeHtml(buildSearchHaystack([...getAttrSearchKeywords(attr), areaNames[areaId]]))}">
                    <div class="attr-row-head">
                      <div>
                        <div class="attr-row-name">${escapeHtml(attr.name)}</div>
                        <div class="attr-row-meta">
                          <span>所要 ${attr.duration_min}分</span>
                          <span>・締切 閉園${attr.line_cut_before_close_min}分前</span>
                          ${attr.dpa_available ? `<span class="badge badge-dpa">DPA ${formatYen(attr.dpa_price)}${stats.dpaAvgSellout ? ` / 平均完売${escapeHtml(stats.dpaAvgSellout)}` : ''}</span>` : ''}
                          ${attr.single_rider ? '<span class="badge badge-sr">SR対応</span>' : ''}
                        </div>
                      </div>
                    </div>
                    <div class="segmented" role="group" aria-label="${escapeHtml(attr.name)}の優先度">
                      ${(['must', 'want', 'skip'])
                        .map(
                          (val) => `
                            <button
                              type="button"
                              class="seg-btn ${p === val ? `is-active is-${val}` : ''}"
                              data-action="set-priority"
                              data-attr-id="${escapeHtml(attr.id)}"
                              data-priority="${val}"
                            >${PRIORITY_LABELS[val]}</button>
                          `
                        )
                        .join('')}
                    </div>
                  </div>
                `;
              })
              .join('')}
          </div>
        `;
      })
      .join('');

    const fixedEventsHtml =
      state.fixedEvents.length === 0
        ? '<p class="muted" style="margin:8px 0 0;">固定予定はありません。</p>'
        : `
          <div class="item-list">
            ${state.fixedEvents
              .slice()
              .sort((a, b) => timeToMin(a.startTime) - timeToMin(b.startTime))
              .map((ev) => {
                const rest = ev.restaurantId ? getRestaurantById(ev.restaurantId) : null;
                const modeLabel =
                  ev.category === 'restaurant' && ev.orderMode ? ORDER_MODE_LABELS[ev.orderMode] || '' : '';
                const badges = [
                  rest ? `<span class="badge badge-want">${escapeHtml(rest.name)}</span>` : '',
                  modeLabel
                    ? `<span class="badge ${ev.orderMode === 'mobile_order' ? 'badge-live' : ev.orderMode === 'priority_seating' ? 'badge-dpa' : ''}">${escapeHtml(modeLabel)}</span>`
                    : '',
                ]
                  .filter(Boolean)
                  .join(' ');
                return `
                  <div class="list-item">
                    <div class="list-item-main">
                      <div class="list-item-title">[${escapeHtml(CATEGORY_LABELS[ev.category] || '予定')}] ${escapeHtml(ev.title)} ${badges}</div>
                      <div class="list-item-sub">${escapeHtml(ev.startTime)}〜${escapeHtml(ev.endTime)} ・ ${escapeHtml(areaNames[ev.area] || ev.area)}</div>
                    </div>
                    <button type="button" class="btn btn-sm btn-outline-danger" data-action="delete-fixed-event" data-event-id="${escapeHtml(ev.id)}">
                      削除
                    </button>
                  </div>
                `;
              })
              .join('')}
          </div>
        `;

    els.panels.settings.innerHTML = `
      <div class="card">
        <h2 class="card-title">来園条件・予算設定</h2>
        <div class="form-grid">
          <div class="field">
            <label class="field-label" for="set-visit-date">利用予定日（任意）</label>
            <input type="date" id="set-visit-date" class="input" value="${escapeHtml(state.settings.visitDate)}" />
          </div>
          <div class="field">
            <label class="field-label" for="set-entry-time">入園時刻</label>
            <input type="time" id="set-entry-time" class="input" value="${escapeHtml(state.settings.entryTime)}" />
          </div>
          <div class="field">
            <label class="field-label" for="set-leave-time">退園予定時刻</label>
            <input type="time" id="set-leave-time" class="input" value="${escapeHtml(state.settings.leaveTime)}" />
          </div>
          <div class="field">
            <label class="field-label" for="set-close-time">閉園時刻</label>
            <input type="time" id="set-close-time" class="input" value="${escapeHtml(state.settings.parkCloseTime)}" />
          </div>
          <div class="field">
            <label class="field-label" for="set-dpa-budget">DPA上限予算 (円)</label>
            <input type="number" inputmode="numeric" id="set-dpa-budget" class="input" min="0" step="500" value="${state.settings.dpaBudgetYen}" />
          </div>
          <div class="field">
            <label class="field-label" for="set-dpa-max-count">DPA最大枚数</label>
            <input type="number" inputmode="numeric" id="set-dpa-max-count" class="input" min="0" max="15" value="${state.settings.dpaMaxCount}" />
          </div>
        </div>

        <div class="field" style="margin-top:8px;">
          <span class="field-label">混雑度補正 (crowd_multiplier)</span>
          <div class="segmented" role="group" aria-label="混雑度補正">
            <button type="button" class="seg-btn ${state.settings.crowdMultiplier === 0.7 ? 'is-active' : ''}" data-action="set-crowd" data-mult="0.7">平日 (0.7)</button>
            <button type="button" class="seg-btn ${state.settings.crowdMultiplier === 1.0 ? 'is-active' : ''}" data-action="set-crowd" data-mult="1.0">通常休日 (1.0)</button>
            <button type="button" class="seg-btn ${state.settings.crowdMultiplier === 1.3 ? 'is-active' : ''}" data-action="set-crowd" data-mult="1.3">繁忙期 (1.3)</button>
          </div>
        </div>

        <div class="field" style="margin-top:8px;">
          <span class="field-label">天候（待ち時間・屋内施設優先を自動補正）</span>
          <div class="segmented segmented-2" role="group" aria-label="天候設定">
            <button type="button" class="seg-btn ${(state.settings.weather || 'sunny') === 'sunny' ? 'is-active' : ''}" data-action="set-weather" data-weather="sunny">☀ 晴れ・くもり</button>
            <button type="button" class="seg-btn ${state.settings.weather === 'rain' ? 'is-active is-want' : ''}" data-action="set-weather" data-weather="rain">☔ 雨（屋内優先・補正）</button>
          </div>
        </div>

        <div class="switch-row" style="margin-top:6px;">
          <div>
            <div class="field-label">シングルライダーを利用する</div>
            <div class="muted">対象施設ごとにON/OFFを選択可能（待ち時間を約60%短縮）</div>
          </div>
          <input
            type="checkbox"
            id="set-single-rider"
            class="switch-input"
            ${state.settings.useSingleRider ? 'checked' : ''}
            aria-label="シングルライダーを利用する"
          />
        </div>
        ${
          state.settings.useSingleRider
            ? `
              <div class="sr-chip-grid">
                ${attractions
                  .filter((a) => a.single_rider)
                  .map((a) => {
                    const active = (state.settings.singleRiderIds || []).includes(a.id);
                    return `
                      <button
                        type="button"
                        class="chip-btn ${active ? 'is-active' : ''}"
                        data-action="toggle-sr-facility"
                        data-attr-id="${escapeHtml(a.id)}"
                      >
                        ${active ? '✓ ' : ''}${escapeHtml(ATTRACTION_COORDS[a.id]?.shortLabel || a.name)}
                      </button>
                    `;
                  })
                  .join('')}
              </div>
            `
            : ''
        }

        <div class="switch-row" style="margin-top:6px; border-top:1px solid var(--border); padding-top:8px;">
          <div>
            <div class="field-label">夜のハーバーショー中（19時台）も乗り物を優先</div>
            <div class="muted">ビリーヴ鑑賞を固定予定に入れていない場合、19時台の待ち時間減少を予測に反映</div>
          </div>
          <input
            type="checkbox"
            id="set-skip-night-show"
            class="switch-input"
            ${state.settings.skipNightShowForRides !== false ? 'checked' : ''}
            aria-label="夜のハーバーショー中も乗り物を優先する"
          />
        </div>
      </div>

      <div class="card" id="planned-order-card">
        <div class="section-heading" style="margin-top:0;">
          <span>📋 回る順番の事前設定（カスタムルート）</span>
          <span class="badge ${state.settings.planMode === 'planned' ? 'badge-plan' : 'badge-want'}">
            ${state.settings.planMode === 'planned' ? `指定順ON (${(state.settings.plannedOrder || []).length}件)` : 'おまかせ中'}
          </span>
        </div>
        <p class="muted" style="margin:0 0 8px;">
          事前にお好みの巡回順を組めます。当日は「タイムライン」「おすすめ」から混雑やDPA・現在地に合わせていつでも入れ替え可能です。
        </p>
        <div class="segmented segmented-2" role="group" aria-label="事前巡回モード">
          <button type="button" class="seg-btn ${state.settings.planMode !== 'planned' ? 'is-active' : ''}" data-action="set-plan-mode" data-mode="auto">✨ おまかせ最適順</button>
          <button type="button" class="seg-btn ${state.settings.planMode === 'planned' ? 'is-active is-want' : ''}" data-action="set-plan-mode" data-mode="planned">📋 事前設定順で回る</button>
        </div>
        <div class="preset-row" style="margin-top:8px;">
          <button type="button" class="btn btn-sm btn-teal" data-action="plan-import-optimal">今の推奨順を取り込む</button>
          <button type="button" class="btn btn-sm btn-secondary" data-action="plan-load-musts">必須施設を順番へ</button>
          <button type="button" class="btn btn-sm btn-outline-danger" data-action="plan-clear">順番クリア</button>
        </div>
        <div class="combo-wrap" style="margin-top:6px;">
          <input
            type="search"
            id="plan-add-attr-input"
            class="input combo-input"
            placeholder="➕ アトラクション・食事のお店を名前で追加（例：アナ雪・アレンデール）"
            autocomplete="off"
            data-selected-label=""
            aria-label="回る順番に施設・食事を追加"
          />
          <button type="button" class="combo-clear-btn" data-action="clear-combo" data-input-id="plan-add-attr-input" aria-label="検索をクリア">✕</button>
          <div class="combo-menu" id="plan-add-attr-menu" hidden></div>
        </div>
        ${
          (state.settings.plannedOrder || []).length === 0
            ? '<p class="muted" style="margin:8px 0 0;">順番リストはまだ空です。「今の推奨順を取り込む」または上の検索から施設・レストランを追加してください。</p>'
            : `
              <div class="plan-order-list">
                ${(state.settings.plannedOrder || [])
                  .map((tok, idx, arr) => {
                    const isRest = isRestPlanToken(tok);
                    const rest = isRest ? getRestaurantById(extractRestId(tok)) : null;
                    const attr = !isRest ? attractionsById.get(tok) : null;
                    if (!rest && !attr) return '';
                    const isDone = Boolean(state.live.active && (state.live.completedIds || []).includes(tok));
                    const aid = escapeHtml(tok);
                    const itemTitle = rest ? `🍽 ${rest.name}` : `🎢 ${attr.name}`;
                    const areaStr = areaNames[rest ? rest.area : attr.area] || (rest ? rest.area : attr.area);
                    const restMode = rest
                      ? state.settings.plannedRestModes?.[rest.id] || getDefaultRestOrderMode(rest)
                      : null;
                    const canToggleRestMode = Boolean(rest && (rest.mobileOrder || rest.prioritySeating));
                    return `
                      <div class="plan-order-item ${isDone ? 'is-done' : ''}">
                        <span class="plan-order-num">${idx + 1}</span>
                        <div class="list-item-main">
                          <div class="list-item-title">
                            ${escapeHtml(itemTitle)}
                            ${rest && restMode ? `<span class="badge ${restMode === 'standby' ? 'badge-want' : 'badge-live'}">${escapeHtml(ORDER_MODE_LABELS[restMode] || '店頭並び')}</span>` : ''}
                            ${isDone ? '<span class="badge badge-live">済</span>' : ''}
                          </div>
                          <div class="list-item-sub">${escapeHtml(areaStr)}${rest ? ` ・ 食事目安${rest.mealDurationMin}分` : ''}</div>
                        </div>
                        <div class="plan-order-btns">
                          ${canToggleRestMode ? `<button type="button" class="tl-mini-btn" data-action="plan-rest-toggle-mode" data-rest-id="${escapeHtml(rest.id)}">MO/PS</button>` : ''}
                          <button type="button" class="tl-mini-btn" data-action="plan-move" data-attr-id="${aid}" data-dir="up" ${idx === 0 ? 'disabled' : ''}>↑</button>
                          <button type="button" class="tl-mini-btn" data-action="plan-move" data-attr-id="${aid}" data-dir="down" ${idx === arr.length - 1 ? 'disabled' : ''}>↓</button>
                          <button type="button" class="tl-mini-btn" data-action="plan-move" data-attr-id="${aid}" data-dir="top">先頭</button>
                          <button type="button" class="tl-mini-btn is-danger" data-action="plan-remove" data-attr-id="${aid}">✕</button>
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>
              <div class="plan-sort-row" style="margin-top:8px;">
                <button type="button" class="btn btn-sm btn-secondary" data-action="plan-sort-distance">📍 近い順</button>
                <button type="button" class="btn btn-sm btn-secondary" data-action="plan-sort-wait">⏱ 空いてる順</button>
                <button type="button" class="btn btn-sm btn-secondary" data-action="plan-sort-optimal">✨ AI最適順</button>
                <button type="button" class="btn btn-sm btn-secondary" data-action="open-map-timeline">🗺 マップで見る</button>
                ${
                  (state.settings.basePlannedOrder || []).length > 0 &&
                  !sameIdOrder(state.settings.basePlannedOrder || [], state.settings.plannedOrder || [])
                    ? '<button type="button" class="btn btn-sm btn-teal" data-action="plan-restore-base">↩ 事前計画へ戻す</button>'
                    : ''
                }
              </div>
            `
        }
      </div>

      <div class="card" id="attraction-picker-card">
        <div class="section-heading" style="margin-top:0;">
          <span>行きたいアトラクション設定</span>
          <span class="badge badge-want">必須${mustCount} / 行けたら${wantCount} / 不要${skipCount}</span>
        </div>
        <div class="preset-row">
          <button type="button" class="btn btn-sm btn-secondary" data-action="preset-popular">人気定番を必須に</button>
          <button type="button" class="btn btn-sm btn-secondary" data-action="preset-all-skip">すべて不要にして選び直す</button>
          <button type="button" class="btn btn-sm btn-secondary" data-action="preset-all-want">すべて行けたら行く</button>
        </div>
        <div class="search-filter-wrap">
          <input
            type="search"
            id="settings-attr-search"
            class="input combo-input"
            value="${escapeHtml(settingsAttrQuery)}"
            placeholder="🔍 アトラクション名で絞り込み（例：アナ雪・タワテラ）"
            autocomplete="off"
            aria-label="アトラクション名で絞り込み"
          />
          <button type="button" class="combo-clear-btn" data-action="clear-search-filter" data-target="settings-attr" aria-label="検索をクリア">✕</button>
        </div>
        <div id="settings-attr-list">${groupedByArea}</div>
      </div>

      <div class="card">
        <div class="section-heading" style="margin-top:0;">
          <span>固定予定（食事・ショー・休憩）</span>
          <button type="button" class="btn btn-sm btn-teal" data-action="add-offpeak-meal">🍽 ピーク回避ランチ追加</button>
        </div>
        <form id="form-add-fixed-event">
          <div class="field">
            <label class="field-label" for="ev-restaurant-input">レストラン選択（任意・名前入力で選択／エリア等自動補完）</label>
            <input type="hidden" id="ev-restaurant" value="" />
            <div class="combo-wrap">
              <input
                type="search"
                id="ev-restaurant-input"
                class="input combo-input"
                placeholder="お店の名前を入力して選択（例：アレンデール・ザンビ・カスバ）"
                autocomplete="off"
                data-selected-label=""
              />
              <button type="button" class="combo-clear-btn" data-action="clear-combo" data-input-id="ev-restaurant-input" aria-label="レストラン選択をクリア">✕</button>
              <div class="combo-menu" id="ev-restaurant-menu" hidden></div>
            </div>
          </div>
          <div class="field">
            <label class="field-label" for="ev-title">予定名</label>
            <input type="text" id="ev-title" class="input" placeholder="例：モバイルオーダー昼食 / ビリーヴ" required />
          </div>
          <div class="form-grid">
            <div class="field">
              <label class="field-label" for="ev-category">種別</label>
              <select id="ev-category" class="select">
                <option value="restaurant">レストラン</option>
                <option value="show">ショー・パレード</option>
                <option value="break">休憩</option>
                <option value="other">その他</option>
              </select>
            </div>
            <div class="field">
              <label class="field-label" for="ev-order-mode">利用方法（食事時）</label>
              <select id="ev-order-mode" class="select">
                <option value="standby">通常利用 / スタンバイ</option>
                <option value="mobile_order">モバイルオーダー (待ち大幅短縮)</option>
                <option value="priority_seating">プライオリティ・シーティング (予約)</option>
              </select>
            </div>
            <div class="field">
              <label class="field-label" for="ev-area">エリア</label>
              <select id="ev-area" class="select">
                ${renderAreaOptions('mediterranean_harbor')}
              </select>
            </div>
            <div class="field">
              <label class="field-label" for="ev-start">開始時刻</label>
              <input type="time" id="ev-start" class="input" value="12:30" required />
            </div>
            <div class="field">
              <label class="field-label" for="ev-end">終了時刻</label>
              <input type="time" id="ev-end" class="input" value="13:15" required />
            </div>
          </div>
          <button type="submit" class="btn btn-primary btn-block" style="margin-top:8px;">固定予定を追加する</button>
        </form>
        ${fixedEventsHtml}
      </div>

      <div class="card">
        <h2 class="card-title">データ管理（ブラウザ自動保存）</h2>
        <p class="muted" style="margin:0 0 10px;">入力内容はすべてお使いの端末に自動保存されます。次回利用時は当日データのみリセットすると便利です。</p>
        <div class="input-row">
          <button type="button" class="btn btn-secondary" style="flex:1;" data-action="confirm-reset-live">当日データのみリセット</button>
          <button type="button" class="btn btn-outline-danger" style="flex:1;" data-action="confirm-reset-all">全データを初期化</button>
        </div>
      </div>
    `;
    applySettingsAttrFilter();
  }

  // Event Delegation: Recommend Panel
  els.panels.recommend.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const { action, attrId, restId, eventId, area, dpaId, start, end, price, budget } = btn.dataset;

    if (action === 'go-picker') {
      switchTab('settings');
      document.getElementById('attraction-picker-card')?.scrollIntoView({ behavior: 'smooth' });
    } else if (action === 'start-live-here') {
      actions.enableLiveMode();
      showToast('当日モードを有効にしました');
    } else if (action === 'complete-here' && attrId) {
      actions.completeAttractionAndMove(attrId);
      showToast('体験済みに記録し現在地を更新しました');
    } else if (action === 'move-area' && area) {
      actions.setCurrentArea(area);
      showToast(`現在地を${areaNames[area] || area}に更新しました`);
    } else if (action === 'mark-dpa-used' && dpaId) {
      actions.toggleDpaUsed(dpaId);
      showToast('DPAを利用済みにしました');
    } else if (action === 'register-proposed-dpa' && attrId && start && end) {
      actions.quickRegisterProposedDpa({
        attractionId: attrId,
        startTime: start,
        endTime: end,
        price: Number(price || 0),
      });
      showToast('DPAを取得済みとして登録し、クールダウンを更新しました');
    } else if (action === 'reopen-suspended' && attrId) {
      actions.reopenAttraction(attrId);
      showToast('運営再開としてルートに復帰しました');
    } else if (action === 'coach-enable-sr') {
      actions.enableAllSingleRider();
      showToast('シングルライダーをすべて有効にしました');
    } else if (action === 'coach-expand-dpa') {
      actions.expandDpaByOne(Number(budget || 2500));
      showToast('DPA上限を+1枚に増やして再計算しました');
    } else if (action === 'coach-switch-meal-mo' && eventId) {
      actions.switchEventToMobileOrder(eventId);
      showToast('モバイルオーダー利用に切り替えて待ち時間を短縮しました');
    } else if (action === 'focus-rest-map' && restId) {
      selectedMapRestId = restId;
      selectedMapAttrId = null;
      mapRouteMode = 'selected';
      switchTab('map');
      renderMap(lastState, lastResult);
    } else if (action === 'quick-add-rest' && restId) {
      const res = actions.quickAddRestaurantEvent(restId);
      if (res.ok) {
        showToast(`${res.startTime}〜${res.endTime}に「${res.restaurant.name}」を食事予定に追加しました`);
      } else {
        showToast(res.error || '追加に失敗しました');
      }
    } else if (action === 'go-timeline-plan') {
      switchTab('timeline');
    } else if (action === 'complete-rest-here' && restId) {
      actions.completePlannedRestaurant(restId);
      const rest = getRestaurantById(restId);
      showToast(`「${rest?.name || restId}」を食事済みにし現在地を更新しました`);
    } else if (action === 'add-rest-to-plan' && restId) {
      const rest = getRestaurantById(restId);
      actions.addToPlannedOrder(toRestPlanToken(restId));
      showToast(`「${rest?.name || restId}」を巡回順リストに追加しました`);
    } else if (action === 'promote-to-plan' && attrId) {
      actions.moveInPlannedOrder(attrId, 'top');
      showToast(`「${getPlanTokenDisplayName(attrId)}」を次の順番に入れ替えました`);
    } else if (action === 'plan-defer-attr' && attrId) {
      actions.moveInPlannedOrder(attrId, 'defer');
      showToast(`「${getPlanTokenDisplayName(attrId)}」を後回しに入れ替えました`);
    }
  });

  // Event Delegation: Timeline Panel
  els.panels.timeline.addEventListener('click', (e) => {
    const comboItem = e.target.closest('.combo-item');
    if (comboItem && comboItem.dataset.comboTarget === 'tl-add-attr') {
      const tok = comboItem.dataset.comboValue || '';
      closeAllComboMenus();
      if (tok) {
        actions.addToPlannedOrder(tok);
        showToast(`「${getPlanTokenDisplayName(tok)}」を回る順番に追加しました`);
      }
      return;
    }

    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const { action, attrId, restId, dir, mode, inputId } = btn.dataset;

    if (action === 'clear-combo' && inputId === 'tl-add-attr-input') {
      const inp = document.getElementById('tl-add-attr-input');
      if (inp) {
        inp.value = '';
        inp.focus();
      }
      openComboMenu(document.getElementById('tl-add-attr-menu'), buildPlanAddAttrCandidates(lastState, '', 'tl-add-attr'));
    } else if (action === 'set-plan-mode' && mode) {
      actions.setPlanMode(mode);
      showToast(mode === 'planned' ? '事前設定順（カスタム入替）で表示中' : 'AIおまかせ最適順で表示中');
    } else if (action === 'open-map-timeline') {
      mapRouteMode = 'timeline';
      switchTab('map');
      renderMap(lastState, lastResult);
    } else if (action === 'tl-rest-toggle-mode' && restId) {
      const res = actions.togglePlannedRestOrderMode(restId);
      if (res.ok) {
        showToast(`利用方法を「${ORDER_MODE_LABELS[res.mode] || res.mode}」に切り替えました`);
      }
    } else if (action === 'plan-sort-distance') {
      actions.reorderPlannedByDistance();
      showToast('現在地から近い順に並べ替えました');
    } else if (action === 'plan-sort-wait') {
      actions.reorderPlannedByWait();
      showToast('待ち時間が短い順に並べ替えました');
    } else if (action === 'plan-sort-optimal') {
      actions.reorderPlannedByOptimal();
      showToast('AI最適順に並べ替えました');
    } else if (action === 'plan-restore-base') {
      const res = actions.restoreBasePlannedOrder();
      showToast(res.ok ? '事前の計画順に戻しました' : '事前計画が保存されていません');
    } else if (action === 'promote-to-plan' && attrId) {
      actions.moveInPlannedOrder(attrId, 'top');
      showToast(`「${getPlanTokenDisplayName(attrId)}」を次の順番に入れ替えました`);
    } else if (action === 'tl-plan-move' && attrId && dir) {
      actions.moveInPlannedOrder(attrId, dir);
      showToast('回る順番を入れ替えました');
    } else if (action === 'tl-plan-remove' && attrId) {
      actions.removeFromPlannedOrder(attrId);
      showToast('順番リストから外しました');
    }
  });

  els.panels.timeline.addEventListener('focusin', (e) => {
    const t = e.target;
    if (t.id === 'tl-add-attr-input') {
      openComboMenu(document.getElementById('tl-add-attr-menu'), buildPlanAddAttrCandidates(lastState, t.value, 'tl-add-attr'));
    }
  });

  els.panels.timeline.addEventListener('input', (e) => {
    const t = e.target;
    if (t.id === 'tl-add-attr-input') {
      openComboMenu(document.getElementById('tl-add-attr-menu'), buildPlanAddAttrCandidates(lastState, t.value, 'tl-add-attr'));
    }
  });

  els.panels.timeline.addEventListener('keydown', (e) => {
    const t = e.target;
    if (t.id !== 'tl-add-attr-input') return;
    const menu = document.getElementById('tl-add-attr-menu');
    if (e.key === 'Enter' && menu && !menu.hidden) {
      const firstItem = menu.querySelector('.combo-item');
      if (firstItem) {
        e.preventDefault();
        firstItem.click();
      }
    } else if (e.key === 'Escape') {
      closeAllComboMenus();
      t.value = '';
      t.blur();
    }
  });

  // Drag-to-pan, Pinch-to-zoom & Tap-guard for Map Viewport
  function markPinchClickGuard() {
    suppressNextMapClick = true;
    if (pinchSuppressTimer) clearTimeout(pinchSuppressTimer);
    pinchSuppressTimer = setTimeout(() => {
      suppressNextMapClick = false;
      pinchSuppressTimer = null;
    }, 260);
  }

  function startPinch(e, vp) {
    if (!e.touches || e.touches.length < 2) return;
    const t0 = e.touches[0];
    const t1 = e.touches[1];
    const svg = document.getElementById('park-svg');
    const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
    if (dist < 10 || !svg || !svg.clientWidth || !svg.clientHeight) return;
    const rect = vp.getBoundingClientRect();
    const midX = (t0.clientX + t1.clientX) / 2 - rect.left;
    const midY = (t0.clientY + t1.clientY) / 2 - rect.top;
    pinchState = {
      startDist: dist,
      startZoom: mapZoom,
      contentRatioX: (vp.scrollLeft + midX) / svg.clientWidth,
      contentRatioY: (vp.scrollTop + midY) / svg.clientHeight,
    };
    dragPan = null;
    markPinchClickGuard();
  }

  els.panels.map.addEventListener('pointerdown', (e) => {
    if (pinchState) return;
    const vp = e.target.closest('#map-viewport');
    if (!vp) return;
    if (e.target.closest('button, select, input, a')) return;
    dragPan = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      scrollLeft: vp.scrollLeft,
      scrollTop: vp.scrollTop,
      moved: false,
    };
    if (e.pointerType === 'mouse') {
      vp.classList.add('is-dragging');
    }
  });

  els.panels.map.addEventListener('pointermove', (e) => {
    if (pinchState) {
      dragPan = null;
      return;
    }
    if (!dragPan || dragPan.pointerId !== e.pointerId) return;
    const dx = e.clientX - dragPan.startX;
    const dy = e.clientY - dragPan.startY;
    if (Math.hypot(dx, dy) > 10) {
      dragPan.moved = true;
      const vp = document.getElementById('map-viewport');
      if (vp && e.pointerType === 'mouse') {
        vp.scrollLeft = dragPan.scrollLeft - dx;
        vp.scrollTop = dragPan.scrollTop - dy;
      }
    }
  });

  const endDragPan = (e) => {
    if (!dragPan || dragPan.pointerId !== e.pointerId) return;
    if (dragPan.moved) {
      suppressNextMapClick = true;
      setTimeout(() => {
        suppressNextMapClick = false;
      }, 60);
    }
    document.getElementById('map-viewport')?.classList.remove('is-dragging');
    dragPan = null;
  };
  els.panels.map.addEventListener('pointerup', endDragPan);
  els.panels.map.addEventListener('pointercancel', endDragPan);

  els.panels.map.addEventListener(
    'touchstart',
    (e) => {
      if (e.touches.length === 2) {
        const vp = e.target.closest('#map-viewport') || document.getElementById('map-viewport');
        if (!vp) return;
        e.preventDefault();
        startPinch(e, vp);
      }
    },
    { passive: false }
  );

  els.panels.map.addEventListener(
    'touchmove',
    (e) => {
      if (e.touches.length !== 2) return;
      const vp = e.target.closest('#map-viewport') || document.getElementById('map-viewport');
      if (!vp) return;
      e.preventDefault();
      if (!pinchState) {
        startPinch(e, vp);
        return;
      }
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const svg = document.getElementById('park-svg');
      if (!svg) return;
      const curDist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
      const rect = vp.getBoundingClientRect();
      const curMidX = (t0.clientX + t1.clientX) / 2 - rect.left;
      const curMidY = (t0.clientY + t1.clientY) / 2 - rect.top;
      const nextZoom = Math.max(
        MIN_MAP_ZOOM,
        Math.min(MAX_MAP_ZOOM, Number((pinchState.startZoom * (curDist / pinchState.startDist)).toFixed(3)))
      );
      mapZoom = nextZoom;
      svg.style.width = `${(mapZoom * 100).toFixed(1)}%`;
      vp.scrollLeft = Math.max(0, pinchState.contentRatioX * svg.clientWidth - curMidX);
      vp.scrollTop = Math.max(0, pinchState.contentRatioY * svg.clientHeight - curMidY);
      updateMapZoomBadge();
      markPinchClickGuard();
    },
    { passive: false }
  );

  const endPinch = (e) => {
    if (pinchState && (!e.touches || e.touches.length < 2)) {
      pinchState = null;
      dragPan = null;
      markPinchClickGuard();
    }
  };
  els.panels.map.addEventListener('touchend', endPinch);
  els.panels.map.addEventListener('touchcancel', endPinch);

  const preventSafariMapGesture = (e) => {
    if (e.target.closest('#map-viewport')) {
      e.preventDefault();
    }
  };
  els.panels.map.addEventListener('gesturestart', preventSafariMapGesture, { passive: false });
  els.panels.map.addEventListener('gesturechange', preventSafariMapGesture, { passive: false });

  els.panels.map.addEventListener(
    'wheel',
    (e) => {
      if (!e.ctrlKey) return;
      const vp = e.target.closest('#map-viewport');
      if (!vp) return;
      e.preventDefault();
      const rect = vp.getBoundingClientRect();
      const factor = Math.exp(-e.deltaY * 0.004);
      applyMapZoomInPlace(mapZoom * factor, e.clientX - rect.left, e.clientY - rect.top);
    },
    { passive: false }
  );

  // Event Delegation: Map Panel
  els.panels.map.addEventListener('click', (e) => {
    const comboItem = e.target.closest('.combo-item');
    if (comboItem) {
      const target = comboItem.dataset.comboTarget;
      const val = comboItem.dataset.comboValue ?? '';
      const label = comboItem.dataset.comboLabel ?? '';
      closeAllComboMenus();
      if (target === 'map-origin') {
        const inp = document.getElementById('map-origin-input');
        if (inp) {
          inp.value = label;
          inp.dataset.selectedLabel = label;
        }
        applyMapOriginValue(val);
      } else if (target === 'map-dest') {
        const inp = document.getElementById('map-dest-input');
        if (inp) {
          inp.value = label;
          inp.dataset.selectedLabel = label;
        }
        applyMapDestValue(val);
      }
      return;
    }

    if (suppressNextMapClick) {
      suppressNextMapClick = false;
      return;
    }
    const actionEl = e.target.closest('[data-action]');
    if (actionEl) {
      const { action, attrId, restId, mode, tapMode, inputId } = actionEl.dataset;
      const fromSvg = Boolean(actionEl.closest('#park-svg'));

      if (action === 'clear-combo' && inputId) {
        const inp = document.getElementById(inputId);
        if (inp) {
          inp.value = '';
          inp.focus();
          if (inputId === 'map-origin-input') {
            openComboMenu(document.getElementById('map-origin-menu'), buildMapOriginCandidates(lastState, lastResult, ''));
          } else if (inputId === 'map-dest-input') {
            openComboMenu(document.getElementById('map-dest-menu'), buildMapDestCandidates(lastState, lastResult, ''));
          }
        }
        return;
      }

      if (action === 'set-map-tap-mode' && tapMode) {
        mapTapMode = tapMode;
        renderMap(lastState, lastResult);
        return;
      }
      if (action === 'toggle-map-route-mode') {
        mapRouteMode = mapRouteMode === 'timeline' ? 'selected' : 'timeline';
        renderMap(lastState, lastResult);
        return;
      }
      if (action === 'select-map-attr' && attrId) {
        if (mapTapMode === 'origin' && fromSvg) {
          const coord = ATTRACTION_COORDS[attrId];
          const attr = attractionsById.get(attrId);
          if (coord && attr) {
            const xy = latLngToMapXY(coord.lat, coord.lng);
            mapTapMode = 'dest';
            actions.setCurrentMapPosition({
              lat: coord.lat,
              lng: coord.lng,
              x: xy.x,
              y: xy.y,
              areaId: attr.area,
              source: 'pin',
              label: `${attr.name}付近`,
              accuracyM: null,
            });
            showToast(`現在地を${attr.name}付近に設定しました`);
          }
          return;
        }
        selectedMapAttrId = attrId;
        selectedMapRestId = null;
        mapRouteMode = 'selected';
        renderMap(lastState, lastResult);
        return;
      }
      if (action === 'select-map-rest' && restId) {
        if (mapTapMode === 'origin' && fromSvg) {
          const rest = getRestaurantById(restId);
          if (rest) {
            mapTapMode = 'dest';
            actions.moveToRestaurant(restId);
            showToast(`現在地を${rest.name}付近に設定しました`);
          }
          return;
        }
        selectedMapRestId = restId;
        selectedMapAttrId = null;
        mapRouteMode = 'selected';
        renderMap(lastState, lastResult);
        return;
      }
      if (action === 'toggle-map-restaurants') {
        showMapRestaurants = !showMapRestaurants;
        renderMap(lastState, lastResult);
        return;
      }
      if (action === 'toggle-map-labels') {
        showAllMapLabels = !showAllMapLabels;
        renderMap(lastState, lastResult);
        return;
      }
      if (action === 'map-center-user') {
        const isLive = Boolean(lastState?.live.active);
        const activePos = isLive && lastState?.live.currentPos ? lastState.live.currentPos : null;
        const baseCenter = AREA_CENTERS[lastResult?.startArea] || AREA_CENTERS.entrance;
        const xy = activePos
          ? { x: activePos.x, y: activePos.y }
          : latLngToMapXY(baseCenter.lat, baseCenter.lng);
        centerMapOnPoint(xy.x, xy.y);
        return;
      }
      if (action === 'set-map-mode' && mode) {
        mapRouteMode = mode;
        renderMap(lastState, lastResult);
        return;
      }
      if (action === 'map-zoom-in') {
        applyMapZoomInPlace(Number((mapZoom + 0.4).toFixed(2)));
        return;
      }
      if (action === 'map-zoom-out') {
        applyMapZoomInPlace(Number((mapZoom - 0.4).toFixed(2)));
        return;
      }
      if (action === 'map-zoom-reset') {
        applyMapZoomInPlace(MIN_MAP_ZOOM);
        const vp = document.getElementById('map-viewport');
        if (vp) {
          vp.scrollLeft = 0;
          vp.scrollTop = 0;
        }
        return;
      }
      if (action === 'clear-map-pin') {
        gpsStatusMsg = '';
        actions.clearCurrentMapPosition();
        showToast('現在地ピンを解除しました');
        return;
      }
      if (action === 'map-complete-here' && attrId) {
        actions.completeAttractionAndMove(attrId);
        showToast('体験済みに記録し現在地を更新しました');
        return;
      }
      if (action === 'map-move-here' && attrId) {
        const coord = ATTRACTION_COORDS[attrId];
        const attr = attractionsById.get(attrId);
        if (coord && attr) {
          const xy = latLngToMapXY(coord.lat, coord.lng);
          actions.setCurrentMapPosition({
            lat: coord.lat,
            lng: coord.lng,
            x: xy.x,
            y: xy.y,
            areaId: attr.area,
            source: 'pin',
            label: `${attr.name}付近`,
            accuracyM: null,
          });
          showToast(`現在地を${attr.name}付近に設定しました`);
        }
        return;
      }
      if (action === 'map-move-rest' && restId) {
        const rest = getRestaurantById(restId);
        if (rest) {
          actions.moveToRestaurant(restId);
          showToast(`現在地を${rest.name}付近に設定しました`);
        }
        return;
      }
      if (action === 'map-add-rest' && restId) {
        const res = actions.quickAddRestaurantEvent(restId);
        if (res.ok) {
          showToast(`${res.startTime}〜${res.endTime}に「${res.restaurant.name}」を追加しました`);
        } else {
          showToast(res.error || '追加に失敗しました');
        }
        return;
      }
      if (action === 'map-add-rest-plan' && restId) {
        const rest = getRestaurantById(restId);
        actions.addToPlannedOrder(toRestPlanToken(restId));
        showToast(`「${rest?.name || restId}」を巡回順リストに追加しました`);
        return;
      }
      if (action === 'request-gps') {
        if (!navigator.geolocation) {
          gpsStatusMsg = 'このブラウザはGPS位置情報に対応していません。地図をタップして現在地を指定できます。';
          renderMap(lastState, lastResult);
          return;
        }
        gpsStatusMsg = 'GPSで現在地を取得しています...';
        renderMap(lastState, lastResult);
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            const { latitude, longitude, accuracy } = pos.coords;
            if (isInsidePark(latitude, longitude)) {
              const xy = latLngToMapXY(latitude, longitude);
              const { areaId } = getNearestArea(latitude, longitude);
              const label = getLocationLabel(latitude, longitude, attractions, areaNames);
              gpsStatusMsg = `GPSで現在地を取得しました（${label}・精度 ±${Math.round(accuracy)}m）`;
              actions.setCurrentMapPosition({
                lat: latitude,
                lng: longitude,
                x: xy.x,
                y: xy.y,
                areaId,
                source: 'gps',
                label,
                accuracyM: Math.round(accuracy),
              });
              showToast('GPSで現在地を更新しました');
            } else {
              const km = (haversineMeters(latitude, longitude, 35.6265, 139.884) / 1000).toFixed(1);
              gpsStatusMsg = `現在地は東京ディズニーシー園外（パークから約${km}km）です。事前テストや移動前確認は、地図上の任意の場所をタップしてピンを置いてください。`;
              renderMap(lastState, lastResult);
            }
          },
          (err) => {
            if (err.code === 1) {
              gpsStatusMsg = '位置情報の許可が拒否されています。ブラウザ設定で許可するか、地図をタップして現在地を指定してください（※スマホでのGPS利用にはHTTPS接続が必要です）。';
            } else {
              gpsStatusMsg = 'GPS位置情報を取得できませんでした。地図をタップして現在地を指定してください。';
            }
            renderMap(lastState, lastResult);
          },
          { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 }
        );
        return;
      }
    }

    // SVGマップ背景タップ（モード別動作：現在地設置 または 最寄りピン吸着で行先選択）
    const svg = e.target.closest('#park-svg');
    if (svg) {
      const ctm = svg.getScreenCTM?.();
      if (!ctm) return;
      const pt = svg.createSVGPoint();
      pt.x = e.clientX;
      pt.y = e.clientY;
      const svgPt = pt.matrixTransform(ctm.inverse());
      const x = Math.max(20, Math.min(VIEWBOX.width - 20, Number(svgPt.x.toFixed(1))));
      const y = Math.max(20, Math.min(VIEWBOX.height - 20, Number(svgPt.y.toFixed(1))));

      if (mapTapMode === 'origin') {
        const { lat, lng } = mapXYToLatLng(x, y);
        const { areaId } = getNearestArea(lat, lng);
        const label = getLocationLabel(lat, lng, attractions, areaNames);
        gpsStatusMsg = '';
        mapTapMode = 'dest';
        actions.setCurrentMapPosition({
          lat,
          lng,
          x,
          y,
          areaId,
          source: 'pin',
          label,
          accuracyM: null,
        });
        showToast(`現在地を「${label}」に設定しました`);
        return;
      }

      const hit = findNearestVisibleMapTarget(x, y, 34);
      if (hit?.kind === 'attr') {
        selectedMapAttrId = hit.id;
        selectedMapRestId = null;
        mapRouteMode = 'selected';
        renderMap(lastState, lastResult);
      } else if (hit?.kind === 'rest') {
        selectedMapRestId = hit.id;
        selectedMapAttrId = null;
        mapRouteMode = 'selected';
        renderMap(lastState, lastResult);
      } else {
        showToast('現在地を動かすには「📍 地図タップで現在地を置く」を選んでください');
      }
    }
  });

  els.panels.map.addEventListener('focusin', (e) => {
    const t = e.target;
    if (t.id === 'map-origin-input') {
      const q = t.value === (t.dataset.selectedLabel || '') ? '' : t.value;
      openComboMenu(document.getElementById('map-origin-menu'), buildMapOriginCandidates(lastState, lastResult, q));
      setTimeout(() => {
        try {
          t.select();
        } catch (_) {}
      }, 0);
    } else if (t.id === 'map-dest-input') {
      const q = t.value === (t.dataset.selectedLabel || '') ? '' : t.value;
      openComboMenu(document.getElementById('map-dest-menu'), buildMapDestCandidates(lastState, lastResult, q));
      setTimeout(() => {
        try {
          t.select();
        } catch (_) {}
      }, 0);
    }
  });

  els.panels.map.addEventListener('input', (e) => {
    const t = e.target;
    if (t.id === 'map-origin-input') {
      openComboMenu(document.getElementById('map-origin-menu'), buildMapOriginCandidates(lastState, lastResult, t.value));
    } else if (t.id === 'map-dest-input') {
      openComboMenu(document.getElementById('map-dest-menu'), buildMapDestCandidates(lastState, lastResult, t.value));
    }
  });

  els.panels.map.addEventListener('keydown', (e) => {
    const t = e.target;
    if (t.id !== 'map-origin-input' && t.id !== 'map-dest-input') return;
    const menuId = t.id === 'map-origin-input' ? 'map-origin-menu' : 'map-dest-menu';
    const menu = document.getElementById(menuId);
    if (e.key === 'Enter' && menu && !menu.hidden) {
      const firstItem = menu.querySelector('.combo-item');
      if (firstItem) {
        e.preventDefault();
        firstItem.click();
      }
    } else if (e.key === 'Escape') {
      closeAllComboMenus();
      t.value = t.dataset.selectedLabel || '';
      t.blur();
    }
  });

  // Event Delegation: Live Panel
  els.panels.live.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const { action, attrId, restId, status, dpaStatus, filter, dpaId } = btn.dataset;

    if (action === 'set-now-time') {
      actions.setCurrentTime(getNowHHMM());
      showToast('現在時刻を反映しました');
    } else if (action === 'open-map-picker') {
      switchTab('map');
    } else if (action === 'dpa-now') {
      const inp = document.getElementById('dpa-purchased-at');
      if (inp) inp.value = getNowHHMM();
    } else if (action === 'toggle-dpa-used' && dpaId) {
      actions.toggleDpaUsed(dpaId);
    } else if (action === 'delete-dpa' && dpaId) {
      actions.deleteDpa(dpaId);
      showToast('DPAを削除しました');
    } else if (action === 'set-live-filter' && filter) {
      liveFilter = filter;
      actions.rerenderOnly();
    } else if (action === 'set-live-rest-filter' && filter) {
      liveRestFilter = filter;
      actions.rerenderOnly();
    } else if (action === 'toggle-completed' && attrId) {
      actions.toggleCompleted(attrId);
    } else if (action === 'set-status' && attrId && status) {
      actions.setStatusOverride(attrId, status);
    } else if (action === 'set-rest-status' && restId && status) {
      actions.setRestaurantStatusOverride(restId, status);
    } else if (action === 'set-dpa-status' && attrId && dpaStatus) {
      actions.setDpaStatusOverride(attrId, dpaStatus);
    } else if (action === 'import-wait-json') {
      const textarea = document.getElementById('bulk-wait-json');
      const raw = textarea?.value?.trim() || '';
      bulkImportDraft = raw;
      if (!raw) {
        showToast('テキストまたはJSONを入力してください');
        return;
      }
      const res = actions.importBulkLive(raw);
      if (res.ok) {
        bulkImportDraft = '';
        const parts = [];
        if (res.waitCount > 0) parts.push(`待ち時間${res.waitCount}件`);
        if (res.statusCount > 0) parts.push(`運営状況${res.statusCount}件`);
        if (res.dpaCount > 0) parts.push(`DPA状況${res.dpaCount}件`);
        if (res.restWaitCount > 0) parts.push(`食事待ち${res.restWaitCount}件`);
        if (res.restStatusCount > 0) parts.push(`食事営業${res.restStatusCount}件`);
        showToast(`${parts.join('・')}を反映しました`);
      } else {
        showToast(res.error || '取り込みに失敗しました');
      }
    } else if (action === 'clear-search-filter') {
      const tgt = btn.dataset.target;
      if (tgt === 'live-attr') {
        liveAttrQuery = '';
        const inp = document.getElementById('live-attr-search');
        if (inp) {
          inp.value = '';
          inp.focus();
        }
        applyLiveAttrFilter();
      } else if (tgt === 'live-rest') {
        liveRestQuery = '';
        const inp = document.getElementById('live-rest-search');
        if (inp) {
          inp.value = '';
          inp.focus();
        }
        applyLiveRestFilter();
      }
    } else if (action === 'clear-wait-overrides') {
      actions.clearWaitOverrides();
      showToast('待ち時間・DPA状況の上書きをクリアしました');
    }
  });

  els.panels.live.addEventListener('change', (e) => {
    const target = e.target;
    if (target.id === 'live-active-toggle') {
      actions.setLiveActive(target.checked);
      showToast(target.checked ? '当日モードを有効にしました' : '事前計画モードに切り替えました');
    } else if (target.id === 'live-current-time') {
      actions.setCurrentTime(target.value);
    } else if (target.id === 'live-current-area') {
      actions.setCurrentArea(target.value);
    } else if (target.id === 'dpa-attr-select') {
      const attr = attractionsById.get(target.value);
      const priceInp = document.getElementById('dpa-price');
      if (attr && priceInp) priceInp.value = String(attr.dpa_price);
    } else if (target.id === 'dpa-start-time') {
      const endInp = document.getElementById('dpa-end-time');
      if (endInp && target.value) {
        endInp.value = minToTime(timeToMin(target.value) + 60);
      }
    } else if (target.dataset.action === 'set-wait-override') {
      actions.setWaitOverride(target.dataset.attrId, target.value);
    } else if (target.dataset.action === 'set-rest-wait-override') {
      actions.setRestaurantWaitOverride(target.dataset.restId, target.value);
    }
  });

  els.panels.live.addEventListener('input', (e) => {
    if (e.target.id === 'bulk-wait-json') {
      bulkImportDraft = e.target.value;
    } else if (e.target.id === 'live-attr-search') {
      liveAttrQuery = e.target.value;
      applyLiveAttrFilter();
    } else if (e.target.id === 'live-rest-search') {
      liveRestQuery = e.target.value;
      applyLiveRestFilter();
    }
  });

  els.panels.live.addEventListener('submit', (e) => {
    if (e.target.id !== 'form-add-dpa') return;
    e.preventDefault();
    const attractionId = document.getElementById('dpa-attr-select')?.value;
    const purchasedAt = document.getElementById('dpa-purchased-at')?.value;
    const startTime = document.getElementById('dpa-start-time')?.value;
    const endTime = document.getElementById('dpa-end-time')?.value;
    const price = Number(document.getElementById('dpa-price')?.value || 0);
    if (!attractionId || !purchasedAt || !startTime || !endTime) return;
    actions.addDpa({ attractionId, purchasedAt, startTime, endTime, price });
    showToast('DPAを登録しました');
  });

  // Event Delegation: Settings Panel
  els.panels.settings.addEventListener('click', (e) => {
    const comboItem = e.target.closest('.combo-item');
    if (comboItem && comboItem.dataset.comboTarget === 'ev-rest') {
      const restId = comboItem.dataset.comboValue ?? '';
      const label = comboItem.dataset.comboLabel ?? '';
      const hiddenEl = document.getElementById('ev-restaurant');
      const inp = document.getElementById('ev-restaurant-input');
      if (hiddenEl) hiddenEl.value = restId;
      if (inp) {
        inp.value = label;
        inp.dataset.selectedLabel = label;
      }
      closeAllComboMenus();
      applySettingsRestSelection(restId);
      return;
    }
    if (comboItem && comboItem.dataset.comboTarget === 'plan-add-attr') {
      const tok = comboItem.dataset.comboValue ?? '';
      closeAllComboMenus();
      if (tok) {
        actions.addToPlannedOrder(tok);
        showToast(`「${getPlanTokenDisplayName(tok)}」を順番リストに追加しました`);
      }
      return;
    }

    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const { action, attrId, restId, priority, mult, weather, eventId, inputId, dir, mode } = btn.dataset;

    if (action === 'clear-combo' && inputId === 'ev-restaurant-input') {
      const hiddenEl = document.getElementById('ev-restaurant');
      const inp = document.getElementById('ev-restaurant-input');
      if (hiddenEl) hiddenEl.value = '';
      if (inp) {
        inp.value = '';
        inp.dataset.selectedLabel = '';
        inp.focus();
      }
      openComboMenu(document.getElementById('ev-restaurant-menu'), buildSettingsRestCandidates(''));
      return;
    }
    if (action === 'clear-combo' && inputId === 'plan-add-attr-input') {
      const inp = document.getElementById('plan-add-attr-input');
      if (inp) {
        inp.value = '';
        inp.focus();
      }
      openComboMenu(document.getElementById('plan-add-attr-menu'), buildPlanAddAttrCandidates(lastState, '', 'plan-add-attr'));
      return;
    }
    if (action === 'set-plan-mode' && mode) {
      actions.setPlanMode(mode);
      showToast(mode === 'planned' ? '事前設定順（カスタム入替）に切り替えました' : 'AIおまかせ最適順に切り替えました');
      return;
    }
    if (action === 'plan-import-optimal') {
      actions.importCurrentOptimalOrder();
      showToast('現在の推奨ルート順をカスタム順に取り込みました');
      return;
    }
    if (action === 'plan-load-musts') {
      actions.loadMustsIntoPlannedOrder();
      showToast('「必須」アトラクションを順番リストに読み込みました');
      return;
    }
    if (action === 'plan-clear') {
      actions.clearPlannedOrder();
      showToast('順番リストをクリアしておまかせ順に戻しました');
      return;
    }
    if (action === 'plan-move' && attrId && dir) {
      actions.moveInPlannedOrder(attrId, dir);
      return;
    }
    if (action === 'plan-remove' && attrId) {
      actions.removeFromPlannedOrder(attrId);
      showToast('順番リストから外しました');
      return;
    }
    if (action === 'plan-sort-distance') {
      actions.reorderPlannedByDistance();
      showToast('現在地から近い順に並べ替えました');
      return;
    }
    if (action === 'plan-sort-wait') {
      actions.reorderPlannedByWait();
      showToast('待ち時間が短い順に並べ替えました');
      return;
    }
    if (action === 'plan-sort-optimal') {
      actions.reorderPlannedByOptimal();
      showToast('AI最適順に並べ替えました');
      return;
    }
    if (action === 'plan-rest-toggle-mode' && restId) {
      const res = actions.togglePlannedRestOrderMode(restId);
      if (res.ok) {
        showToast(`利用方法を「${ORDER_MODE_LABELS[res.mode] || res.mode}」に切り替えました`);
      }
      return;
    }
    if (action === 'open-map-timeline') {
      mapRouteMode = 'timeline';
      switchTab('map');
      renderMap(lastState, lastResult);
      return;
    }
    if (action === 'plan-restore-base') {
      const res = actions.restoreBasePlannedOrder();
      showToast(res.ok ? '事前の計画順に戻しました' : '事前計画が保存されていません');
      return;
    }
    if (action === 'clear-search-filter' && btn.dataset.target === 'settings-attr') {
      settingsAttrQuery = '';
      const inp = document.getElementById('settings-attr-search');
      if (inp) {
        inp.value = '';
        inp.focus();
      }
      applySettingsAttrFilter();
      return;
    }

    if (action === 'set-crowd' && mult) {
      actions.setCrowdMultiplier(Number(mult));
    } else if (action === 'set-weather' && weather) {
      actions.setWeather(weather);
    } else if (action === 'toggle-sr-facility' && attrId) {
      actions.toggleSingleRiderFacility(attrId);
    } else if (action === 'add-offpeak-meal') {
      const res = actions.addOffPeakMeal();
      if (res.ok) {
        showToast(`${res.slot.startTime}〜${res.slot.endTime}に「${res.restaurant?.name || 'ピーク回避ランチ'}」を追加しました`);
      } else {
        showToast(res.error);
      }
    } else if (action === 'set-priority' && attrId && priority) {
      actions.setPriority(attrId, priority);
    } else if (action === 'preset-popular') {
      actions.applyPriorityPreset('popular');
      showToast('人気定番6施設を「必須」に設定しました');
    } else if (action === 'preset-all-skip') {
      actions.applyPriorityPreset('all_skip');
      showToast('すべて「不要」にしました。乗りたいものを選んでください');
    } else if (action === 'preset-all-want') {
      actions.applyPriorityPreset('all_want');
      showToast('すべて「行けたら」に設定しました');
    } else if (action === 'delete-fixed-event' && eventId) {
      actions.deleteFixedEvent(eventId);
      showToast('固定予定を削除しました');
    } else if (action === 'confirm-reset-live') {
      openConfirmDialog({
        title: '当日データのみリセット',
        message: '体験済みチェック、上書き待ち時間、登録済みDPAを消去して事前計画モードに戻します。設定や固定予定は残ります。',
        confirmLabel: 'リセットする',
        onConfirm: () => {
          actions.resetLive();
          showToast('当日データをリセットしました');
        },
      });
    } else if (action === 'confirm-reset-all') {
      openConfirmDialog({
        title: '全データを初期化',
        message: '事前設定・行きたいアトラクション・固定予定・当日データをすべて初期状態に戻します。',
        confirmLabel: '初期化する',
        onConfirm: () => {
          actions.resetAll();
          showToast('すべてのデータを初期化しました');
        },
      });
    }
  });

  els.panels.settings.addEventListener('change', (e) => {
    const t = e.target;
    if (t.id === 'set-visit-date') actions.updateSetting('visitDate', t.value);
    else if (t.id === 'set-entry-time') actions.updateSetting('entryTime', t.value);
    else if (t.id === 'set-leave-time') actions.updateSetting('leaveTime', t.value);
    else if (t.id === 'set-close-time') actions.updateSetting('parkCloseTime', t.value);
    else if (t.id === 'set-dpa-budget') actions.updateSetting('dpaBudgetYen', Math.max(0, Number(t.value || 0)));
    else if (t.id === 'set-dpa-max-count') actions.updateSetting('dpaMaxCount', Math.max(0, Number(t.value || 0)));
    else if (t.id === 'set-single-rider') actions.toggleSingleRider(t.checked);
    else if (t.id === 'set-skip-night-show') actions.toggleSkipNightShow(t.checked);
  });

  els.panels.settings.addEventListener('focusin', (e) => {
    const t = e.target;
    if (t.id === 'ev-restaurant-input') {
      const q = t.value === (t.dataset.selectedLabel || '') ? '' : t.value;
      openComboMenu(document.getElementById('ev-restaurant-menu'), buildSettingsRestCandidates(q));
      setTimeout(() => {
        try {
          t.select();
        } catch (_) {}
      }, 0);
    } else if (t.id === 'plan-add-attr-input') {
      openComboMenu(document.getElementById('plan-add-attr-menu'), buildPlanAddAttrCandidates(lastState, t.value, 'plan-add-attr'));
    }
  });

  els.panels.settings.addEventListener('input', (e) => {
    const t = e.target;
    if (t.id === 'settings-attr-search') {
      settingsAttrQuery = t.value;
      applySettingsAttrFilter();
    } else if (t.id === 'plan-add-attr-input') {
      openComboMenu(document.getElementById('plan-add-attr-menu'), buildPlanAddAttrCandidates(lastState, t.value, 'plan-add-attr'));
    } else if (t.id === 'ev-restaurant-input') {
      const hiddenEl = document.getElementById('ev-restaurant');
      if (hiddenEl && t.value !== (t.dataset.selectedLabel || '')) {
        hiddenEl.value = '';
      }
      openComboMenu(document.getElementById('ev-restaurant-menu'), buildSettingsRestCandidates(t.value));
    }
  });

  els.panels.settings.addEventListener('keydown', (e) => {
    const t = e.target;
    if (t.id !== 'ev-restaurant-input' && t.id !== 'plan-add-attr-input') return;
    const menuId = t.id === 'ev-restaurant-input' ? 'ev-restaurant-menu' : 'plan-add-attr-menu';
    const menu = document.getElementById(menuId);
    if (e.key === 'Enter' && menu && !menu.hidden) {
      const firstItem = menu.querySelector('.combo-item');
      if (firstItem) {
        e.preventDefault();
        firstItem.click();
      }
    } else if (e.key === 'Escape') {
      closeAllComboMenus();
      t.value = t.dataset.selectedLabel || '';
      t.blur();
    }
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.combo-wrap')) {
      closeAllComboMenus();
      ['map-origin-input', 'map-dest-input', 'ev-restaurant-input', 'plan-add-attr-input', 'tl-add-attr-input'].forEach((id) => {
        const inp = document.getElementById(id);
        if (inp && document.activeElement !== inp) {
          inp.value = inp.dataset.selectedLabel || '';
        }
      });
    }
  });

  els.panels.settings.addEventListener('submit', (e) => {
    if (e.target.id !== 'form-add-fixed-event') return;
    e.preventDefault();
    const title = document.getElementById('ev-title')?.value?.trim();
    const category = document.getElementById('ev-category')?.value || 'other';
    const area = document.getElementById('ev-area')?.value || 'mediterranean_harbor';
    const startTime = document.getElementById('ev-start')?.value;
    const endTime = document.getElementById('ev-end')?.value;
    const restaurantId = document.getElementById('ev-restaurant')?.value || null;
    const orderMode = document.getElementById('ev-order-mode')?.value || 'standby';
    if (!title || !startTime || !endTime) return;
    if (timeToMin(endTime) <= timeToMin(startTime)) {
      showToast('終了時刻は開始時刻より後にしてください');
      return;
    }
    actions.addFixedEvent({
      title,
      category,
      area,
      startTime,
      endTime,
      restaurantId,
      orderMode: category === 'restaurant' ? orderMode : 'standby',
    });
    showToast('固定予定を追加しました');
  });

  function renderAll(state, result, { preserveLiveDom = false, preserveSettingsDom = false } = {}) {
    lastState = state;
    lastResult = result;
    renderHeader(state, result);
    renderRecommend(state, result);
    renderMap(state, result);
    renderTimeline(state, result);
    if (!preserveLiveDom) {
      renderLive(state, result);
      applyLiveAttrFilter();
      applyLiveRestFilter();
    } else {
      const liveToggle = document.getElementById('live-active-toggle');
      if (liveToggle) liveToggle.checked = Boolean(state.live.active);
    }
    if (!preserveSettingsDom) {
      renderSettings(state);
    }
  }

  function renderError(messageHtml) {
    els.loadError.hidden = false;
    els.loadError.innerHTML = messageHtml;
  }

  return {
    renderAll,
    renderError,
    showToast,
  };
}
