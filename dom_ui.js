/**
 * dom_ui.js
 * @version v1.6 (Quip/Goal/ClearHeart Float Expansion, 3D Re-Projection Tracking, Jog 0.48/0.72 Sync & Renderer Layout Cache - Pattern B Phase 5)
 * @changes
 *   - flushFloatTextQueue() にプレイ中セリフ（quippink / quiprose → tone-pink/rose is-quip・2250ms）、ゴール台詞（goalpink → tone-pink is-goal-quip・1500ms）、クリア時自前SVGハート（clearheart → float-heart・SVG_HEART描画・1700ms）の専用展開を追加（通常スコア920msは維持）
 *   - 滞在型フローティング要素（is-quip / is-goal-quip / float-heart）のワールド座標を保持し、flushFloatTextQueue() 呼出ごとに毎描画フレームで3D再投影追従する updateTrackedFloatPositions() を追加（カメラズーム中の画面ズレ0px化）
 *   - setJogDotsState() の上下ドット発光閾値をはしご吸着35.8°化に合わせて 0.48 / 0.72 へ同期
 *   - updateLayout() にレンダラー専用キャッシュ（rendererLayoutCache）を導入し、renderer/camera 参照・幅・高さ・DPR の変化時のみ setSize() / updateProjectionMatrix() を実行するようガード
 *
 * Tier 4 UIモジュール：DOM構築・カスタムSVG描画・HUD差分更新・モーダル＆レイアウト自動調節
 */

import {
  ENABLE_DEBUG_TOOLS,
  MAX_DPR,
  POWER_UP_DURATION,
  POWER_UP_WARN_SEC,
  STAGE_META,
  PlatformDetector,
  escapeHTML,
  formatScore,
  clamp,
  safeFinite
} from './constants.js?v=1';

import {
  gameState,
  viewportState,
  pendingFloatTextQueue,
  clearFloatTextQueue
} from './world_state.js?v=1';

import { isSoundEnabled } from './audio.js?v=1';
import { world3D } from './world.js?v=1';
import { projectWorldToScreen } from './camera.js?v=1';

/* ============================================================================
 * 1. カスタム SVG アイコン定義（絵文字・記号文字完全不使用・自前ベクター描画）
 * ========================================================================== */

/** 音量 OFF（デフォルト）：スピーカー本体 ＋ 右側に斜めクロス × */
const SVG_SOUND_OFF =
  '<svg class="util-btn-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M11 5L6 9H3v6h3l5 4V5z" fill="currentColor" fill-opacity="0.18"/>' +
    '<line x1="16" y1="9.5" x2="21" y2="14.5"/>' +
    '<line x1="21" y1="9.5" x2="16" y2="14.5"/>' +
  '</svg>';

/** 音量 ON：スピーカー本体 ＋ 2重音波アーク */
const SVG_SOUND_ON =
  '<svg class="util-btn-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M11 5L6 9H3v6h3l5 4V5z" fill="currentColor" fill-opacity="0.26"/>' +
    '<path d="M15.4 8.6a4.8 4.8 0 0 1 0 6.8"/>' +
    '<path d="M18.6 5.8a8.8 8.8 0 0 1 0 12.4"/>' +
  '</svg>';

/** リスタート：270°の滑らかな円弧パス ＋ 先端アローヘッド */
const SVG_RESTART =
  '<svg class="util-btn-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M20 12a8 8 0 1 1-2.34-5.66L20 8.6"/>' +
    '<polyline points="20 3.8 20 8.6 15.2 8.6"/>' +
  '</svg>';

/** パンチボタン：文字なし・衝撃波付きフィスト（拳）アイコン */
const SVG_PUNCH =
  '<svg class="action-btn-svg" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M10 14.5v-3a2 2 0 0 1 4 0v2.5M14 14v-3.5a2 2 0 0 1 4 0V14M18 14v-2.8a2 2 0 0 1 4 0V15M22 15.2v-1.8a1.9 1.9 0 0 1 3.8 0v4.8c0 4.2-3.2 7.3-7.6 7.3h-2.4c-3.8 0-6.8-2.6-6.8-6.4v-3.1a2 2 0 0 1 4 0" fill="currentColor" fill-opacity="0.22"/>' +
    '<path d="M5.5 8.5L8 10.5M4.5 14.5H7.2M26.5 8.5L24 10.5" stroke-width="2"/>' +
  '</svg>';

/** ジャンプボタン：文字なし・太め上向きアローアイコン */
const SVG_JUMP =
  '<svg class="action-btn-svg" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M16 25V8"/>' +
    '<path d="M8.5 15.5L16 7.5l7.5 8"/>' +
    '<line x1="11" y1="26.5" x2="21" y2="26.5" stroke-width="2.2" stroke-opacity="0.7"/>' +
  '</svg>';

/** HUD ライフハート：カスタムSVG */
const SVG_HEART =
  '<svg class="hud-heart-svg" viewBox="0 0 20 20" fill="none" aria-hidden="true">' +
    '<path d="M10 17.2l-1.2-1.1C4.4 12.2 1.8 9.8 1.8 6.7 1.8 4.3 3.7 2.5 6 2.5c1.4 0 2.8.7 4 2 1.2-1.3 2.6-2 4-2 2.3 0 4.2 1.8 4.2 4.2 0 3.1-2.6 5.5-7 9.4L10 17.2z" fill="#fb7185" stroke="#fecdd3" stroke-width="1"/>' +
  '</svg>';

/** HUD ボーナスタイマー：カスタムSVG時計 */
const SVG_TIMER =
  '<svg class="hud-timer-svg" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<circle cx="10" cy="11" r="6.8"/>' +
    '<path d="M10 7.6V11l2.4 1.6"/>' +
    '<line x1="7.5" y1="2.2" x2="12.5" y2="2.2"/>' +
  '</svg>';

/** デバッグUI用カスタムSVG（歯車 / 閉じる×：ENABLE_DEBUG_TOOLS=true 時のみ使用） */
const SVG_DEBUG_GEAR =
  '<svg class="debug-gear-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<circle cx="12" cy="12" r="3.2"/>' +
    '<path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>' +
  '</svg>';

const SVG_DEBUG_CLOSE =
  '<svg class="debug-close-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<line x1="6" y1="6" x2="18" y2="18"/>' +
    '<line x1="18" y1="6" x2="6" y2="18"/>' +
  '</svg>';

/* ============================================================================
 * 2. 共有 DOM 参照キャッシュ ＆ 内部ステート
 * ========================================================================== */

export const uiRefs = {
  appRoot: null,
  canvasContainer: null,
  powerFrame: null,
  floatLayer: null,
  headerEl: null,
  hudStage: null,
  hudHearts: null,
  heartNodes: [],
  hudScore: null,
  hudBonus: null,
  powerBarWrap: null,
  powerBar: null,
  stageBanner: null,
  stageBannerCode: null,
  stageBannerSub: null,
  controlsDeckEl: null,
  jogZone: null,
  jogBase: null,
  jogKnob: null,
  jogDotUp: null,
  jogDotDown: null,
  jogDotLeft: null,
  jogDotRight: null,
  rightControls: null,
  btnPunch: null,
  btnJump: null,
  utilityDock: null,
  btnSound: null,
  btnQuickReset: null,
  overlayModal: null,
  modalCard: null,
  modalBadge: null,
  modalScoreVal: null,
  btnStart: null,
  btnDebug: null,
  debugPanel: null,
  btnDebugClose: null,
  btnDebugApply: null,
  debugStageBtns: [],
  debugLevelBtns: []
};

/** HUD 前回値キャッシュ（変化フレームのみ DOM 更新：第7章 7.4 準拠） */
const hudCache = {
  stageText: '',
  hp: -1,
  scoreText: '',
  bonusText: '',
  bonusLow: false,
  powerVisible: false,
  powerWarning: false,
  powerPct: -1,
  showResetBtn: null,
  resetConfirm: false,
  soundOn: null
};

/** ジョグ方向ドット前回値キャッシュ */
const jogDotCache = {
  up: false,
  down: false,
  left: false,
  right: false
};

/** モーダル開閉競合防止・オプティカルセンター rAF デバウンス・デバッグパネル状態 */
let isModalOpen = false;
let modalHideTimerId = null;
let modalCenterRafId = null;
let bannerHideTimerId = null;
let isMounted = false;
let debugPanelOpen = false;

/** DOM 実測占有帯（topOccPx / botOccPx）の直前有効値キャッシュ（非表示・高さ 0 瞬間用フォールバック） */
let lastValidTopOccPx = 0;
let lastValidBotOccPx = 0;

/** レンダラー／カメラ同期の前回値キャッシュ（不要な setSize / updateProjectionMatrix 抑止） */
const rendererLayoutCache = {
  renderer: null,
  camera: null,
  w: 0,
  h: 0,
  dpr: 0
};

/** 毎描画フレームで3Dワールド座標を再投影追従する滞在型フローティング要素リスト */
const activeTrackedFloats = [];

/** ゼロアロケーション投影用ワークバッファ */
const _floatProjOut = { x: 0, y: 0, visible: false };
const MAX_ACTIVE_FLOAT_NODES = 20;

/* ============================================================================
 * 3. 自律 DOM マウント（mountDOM：main.js 冒頭で injectStyles() 直後に同期実行）
 * ========================================================================== */

/**
 * ゲームの全 UI・キャンバスコンテナを自律的に DOM へ構築する
 * ※ Layer 1 ローダーの初期スピナーを壊さないよう既存 body 子要素は保持しつつ #app-root を生成
 * @returns {typeof uiRefs}
 */
export function mountDOM() {
  if (isMounted && uiRefs.appRoot && uiRefs.appRoot.parentNode) {
    return uiRefs;
  }

  const existing = document.getElementById('app-root');
  if (existing && existing.parentNode) {
    existing.parentNode.removeChild(existing);
  }

  const appRoot = document.createElement('div');
  appRoot.id = 'app-root';

  const heartsMarkup = SVG_HEART + SVG_HEART + SVG_HEART;

  // 第1層 DOM 生成遮断：ENABLE_DEBUG_TOOLS === true の場合のみデバッグUIを生成
  const debugMarkup = ENABLE_DEBUG_TOOLS
    ? '<div id="btn-debug" role="button" tabindex="0" aria-label="デバッグメニュー" aria-expanded="false">' +
        SVG_DEBUG_GEAR +
        '<span>DBG</span>' +
      '</div>' +
      '<div id="debug-panel" class="is-hidden" role="dialog" aria-modal="true" aria-label="デバッグ ステージ・レベル選択">' +
        '<div class="debug-card">' +
          '<div class="debug-header">' +
            '<div class="debug-title-wrap">' +
              SVG_DEBUG_GEAR +
              '<span>DEBUG STAGE / LEVEL</span>' +
            '</div>' +
            '<div id="btn-debug-close" role="button" tabindex="0" aria-label="閉じる">' +
              SVG_DEBUG_CLOSE +
            '</div>' +
          '</div>' +
          '<div class="debug-section">' +
            '<div class="debug-section-label">STAGE</div>' +
            '<div class="debug-stage-grid">' +
              '<div class="debug-opt-btn is-selected" data-debug-stage="0" role="button" tabindex="0" aria-pressed="true">' +
                '<span class="debug-opt-code">25m</span>' +
                '<span class="debug-opt-sub">Iron Girders</span>' +
              '</div>' +
              '<div class="debug-opt-btn" data-debug-stage="1" role="button" tabindex="0" aria-pressed="false">' +
                '<span class="debug-opt-code">50m</span>' +
                '<span class="debug-opt-sub">Conveyor</span>' +
              '</div>' +
              '<div class="debug-opt-btn" data-debug-stage="2" role="button" tabindex="0" aria-pressed="false">' +
                '<span class="debug-opt-code">75m</span>' +
                '<span class="debug-opt-sub">Elevator</span>' +
              '</div>' +
              '<div class="debug-opt-btn" data-debug-stage="3" role="button" tabindex="0" aria-pressed="false">' +
                '<span class="debug-opt-code">100m</span>' +
                '<span class="debug-opt-sub">Rivet</span>' +
              '</div>' +
            '</div>' +
          '</div>' +
          '<div class="debug-section">' +
            '<div class="debug-section-label">LEVEL</div>' +
            '<div class="debug-level-grid">' +
              '<div class="debug-opt-btn is-selected" data-debug-level="1" role="button" tabindex="0" aria-pressed="true"><span class="debug-opt-code">L1</span></div>' +
              '<div class="debug-opt-btn" data-debug-level="2" role="button" tabindex="0" aria-pressed="false"><span class="debug-opt-code">L2</span></div>' +
              '<div class="debug-opt-btn" data-debug-level="3" role="button" tabindex="0" aria-pressed="false"><span class="debug-opt-code">L3</span></div>' +
              '<div class="debug-opt-btn" data-debug-level="4" role="button" tabindex="0" aria-pressed="false"><span class="debug-opt-code">L4</span></div>' +
              '<div class="debug-opt-btn" data-debug-level="5" role="button" tabindex="0" aria-pressed="false"><span class="debug-opt-code">L5</span></div>' +
            '</div>' +
          '</div>' +
          '<div id="btn-debug-apply" role="button" tabindex="0">この条件で開始</div>' +
        '</div>' +
      '</div>'
    : '';

  appRoot.innerHTML =
    '<div id="game-canvas-container"></div>' +
    '<div id="power-frame" aria-hidden="true"></div>' +
    '<div id="float-layer" aria-hidden="true"></div>' +

    // 上段 HUD（高さ 30px・スコア等ステータス表示専用・操作ボタンなし）
    '<header id="game-header">' +
      '<div class="hud-bar">' +
        '<div class="hud-left">' +
          '<span id="hud-stage">L1·25m</span>' +
          '<div id="hud-hearts" aria-label="ライフ">' + heartsMarkup + '</div>' +
        '</div>' +
        '<div id="hud-score-wrap">' +
          '<span class="hud-score-label">SCORE</span>' +
          '<span id="hud-score">00000</span>' +
        '</div>' +
        '<div id="hud-bonus-wrap" aria-label="ボーナス制限時間">' +
          SVG_TIMER +
          '<span id="hud-bonus">3000</span>' +
        '</div>' +
      '</div>' +
      '<div id="power-bar-wrap">' +
        '<div id="power-bar"></div>' +
      '</div>' +
    '</header>' +

    // ステージ開始・切替バナー
    '<div id="stage-banner" aria-live="polite">' +
      '<span id="stage-banner-code">LOOP 1 · 25m</span>' +
      '<span id="stage-banner-sub">6層の鉄骨と転がるタルを突破せよ！</span>' +
    '</div>' +

    // 下段操作デッキ（左：文字なし仮想ジョグ / 右：文字なしカスタムSVGパンチ＆ジャンプ）
    '<div id="controls-deck">' +
      '<div id="jog-zone">' +
        '<div id="jog-base">' +
          '<span class="jog-dot jog-dot-up" id="jog-dot-up"></span>' +
          '<span class="jog-dot jog-dot-down" id="jog-dot-down"></span>' +
          '<span class="jog-dot jog-dot-left" id="jog-dot-left"></span>' +
          '<span class="jog-dot jog-dot-right" id="jog-dot-right"></span>' +
          '<div id="jog-knob"></div>' +
        '</div>' +
      '</div>' +
      '<div id="right-controls">' +
        '<div id="btn-punch" class="action-btn" role="button" tabindex="0" aria-label="パンチ">' +
          SVG_PUNCH +
        '</div>' +
        '<div id="btn-jump" class="action-btn" role="button" tabindex="0" aria-label="ジャンプ">' +
          SVG_JUMP +
        '</div>' +
      '</div>' +
    '</div>' +

    // 下段中央最下端ユーティリティドック（z-index: 60・リザルト中でも音量操作可能）
    '<div id="utility-dock">' +
      '<div id="btn-sound" class="util-btn" role="button" tabindex="0" data-audio-toggle="true" aria-label="サウンド切替" aria-pressed="false">' +
        SVG_SOUND_OFF +
      '</div>' +
      '<div id="btn-quick-reset" class="util-btn is-hidden" role="button" tabindex="0" aria-label="リスタート" aria-pressed="false">' +
        SVG_RESTART +
      '</div>' +
    '</div>' +

    // シンプル得点リザルト オーバーレイモーダル（初期非表示・backdrop-filter 不使用）
    '<div id="overlay-modal" class="is-hidden" style="display:none;">' +
      '<div class="modal-card" id="modal-card">' +
        '<div id="modal-badge" class="modal-badge">GAME OVER</div>' +
        '<div class="modal-score-box">' +
          '<span class="modal-score-label">SCORE</span>' +
          '<span id="modal-score-val">0</span>' +
        '</div>' +
        '<div id="btn-start" role="button" tabindex="0">もう一度プレイ</div>' +
      '</div>' +
    '</div>' +

    debugMarkup;

  document.body.appendChild(appRoot);

  // DOM 参照を一括キャッシュ
  uiRefs.appRoot = appRoot;
  uiRefs.canvasContainer = appRoot.querySelector('#game-canvas-container');
  uiRefs.powerFrame = appRoot.querySelector('#power-frame');
  uiRefs.floatLayer = appRoot.querySelector('#float-layer');
  uiRefs.headerEl = appRoot.querySelector('#game-header');
  uiRefs.hudStage = appRoot.querySelector('#hud-stage');
  uiRefs.hudHearts = appRoot.querySelector('#hud-hearts');
  uiRefs.heartNodes = Array.from(appRoot.querySelectorAll('#hud-hearts .hud-heart-svg'));
  uiRefs.hudScore = appRoot.querySelector('#hud-score');
  uiRefs.hudBonus = appRoot.querySelector('#hud-bonus');
  uiRefs.powerBarWrap = appRoot.querySelector('#power-bar-wrap');
  uiRefs.powerBar = appRoot.querySelector('#power-bar');
  uiRefs.stageBanner = appRoot.querySelector('#stage-banner');
  uiRefs.stageBannerCode = appRoot.querySelector('#stage-banner-code');
  uiRefs.stageBannerSub = appRoot.querySelector('#stage-banner-sub');
  uiRefs.controlsDeckEl = appRoot.querySelector('#controls-deck');
  uiRefs.jogZone = appRoot.querySelector('#jog-zone');
  uiRefs.jogBase = appRoot.querySelector('#jog-base');
  uiRefs.jogKnob = appRoot.querySelector('#jog-knob');
  uiRefs.jogDotUp = appRoot.querySelector('#jog-dot-up');
  uiRefs.jogDotDown = appRoot.querySelector('#jog-dot-down');
  uiRefs.jogDotLeft = appRoot.querySelector('#jog-dot-left');
  uiRefs.jogDotRight = appRoot.querySelector('#jog-dot-right');
  uiRefs.rightControls = appRoot.querySelector('#right-controls');
  uiRefs.btnPunch = appRoot.querySelector('#btn-punch');
  uiRefs.btnJump = appRoot.querySelector('#btn-jump');
  uiRefs.utilityDock = appRoot.querySelector('#utility-dock');
  uiRefs.btnSound = appRoot.querySelector('#btn-sound');
  uiRefs.btnQuickReset = appRoot.querySelector('#btn-quick-reset');
  uiRefs.overlayModal = appRoot.querySelector('#overlay-modal');
  uiRefs.modalCard = appRoot.querySelector('#modal-card');
  uiRefs.modalBadge = appRoot.querySelector('#modal-badge');
  uiRefs.modalScoreVal = appRoot.querySelector('#modal-score-val');
  uiRefs.btnStart = appRoot.querySelector('#btn-start');

  if (ENABLE_DEBUG_TOOLS) {
    uiRefs.btnDebug = appRoot.querySelector('#btn-debug');
    uiRefs.debugPanel = appRoot.querySelector('#debug-panel');
    uiRefs.btnDebugClose = appRoot.querySelector('#btn-debug-close');
    uiRefs.btnDebugApply = appRoot.querySelector('#btn-debug-apply');
    uiRefs.debugStageBtns = Array.from(appRoot.querySelectorAll('[data-debug-stage]'));
    uiRefs.debugLevelBtns = Array.from(appRoot.querySelectorAll('[data-debug-level]'));
  } else {
    uiRefs.btnDebug = null;
    uiRefs.debugPanel = null;
    uiRefs.btnDebugClose = null;
    uiRefs.btnDebugApply = null;
    uiRefs.debugStageBtns = [];
    uiRefs.debugLevelBtns = [];
  }

  // モーダル背景での iOS ラバーバンドスクロール完全遮断（第7章 7.3 準拠）
  if (uiRefs.overlayModal) {
    uiRefs.overlayModal.addEventListener('touchmove', (e) => {
      if (e.cancelable) e.preventDefault();
    }, { passive: false });
  }

  if (uiRefs.debugPanel) {
    uiRefs.debugPanel.addEventListener('touchmove', (e) => {
      if (e.cancelable) e.preventDefault();
    }, { passive: false });
  }

  // HUDキャッシュリセット＋初期同期
  hudCache.stageText = '';
  hudCache.hp = -1;
  hudCache.scoreText = '';
  hudCache.bonusText = '';
  hudCache.bonusLow = false;
  hudCache.powerVisible = false;
  hudCache.powerWarning = false;
  hudCache.powerPct = -1;
  hudCache.showResetBtn = null;
  hudCache.resetConfirm = false;
  hudCache.soundOn = null;

  isMounted = true;
  isModalOpen = false;
  debugPanelOpen = false;
  syncSoundButtonUI(isSoundEnabled());
  updateHUD(true);

  return uiRefs;
}

/* ============================================================================
 * 4. 8イベント安全タップバインド規格（bindSafeTap：第7章 7.4 厳守）
 *    - マウス系4種＋タッチ系4種の計8イベントすべてに stopPropagation()
 *    - 24px 指ズレ許容 / 350ms 二重発火防止 / touchcancel リセット
 * ========================================================================== */

const TAP_MOVE_TOLERANCE_PX = 24;
const TAP_DEBOUNCE_MS = 350;

/**
 * UI ボタン（<div role="button"> 等）へ 8イベント安全タップ規格をバインドする
 * @param {HTMLElement|null} el
 * @param {(e: Event) => void} onTap
 * @param {{debounceMs?: number}} [options]
 */
export function bindSafeTap(el, onTap, options = {}) {
  if (!el || typeof onTap !== 'function') return;

  const debounceMs = Math.max(80, safeFinite(options.debounceMs, TAP_DEBOUNCE_MS));
  let trackingTouchId = null;
  let trackingMouse = false;
  let startX = 0;
  let startY = 0;
  let canceled = false;
  let lastFiredAt = 0;

  const clearPressState = () => {
    trackingTouchId = null;
    trackingMouse = false;
    canceled = false;
    el.classList.remove('pressed');
  };

  const triggerOnce = (e) => {
    const now = Date.now();
    if (now - lastFiredAt < debounceMs) return;
    lastFiredAt = now;
    onTap(e);
  };

  // --- タッチ系 4 イベント ---
  el.addEventListener('touchstart', (e) => {
    e.stopPropagation();
    if (!e.changedTouches || e.changedTouches.length === 0) return;
    if (trackingTouchId !== null) return;
    const t = e.changedTouches[0];
    trackingTouchId = t.identifier;
    startX = t.clientX;
    startY = t.clientY;
    canceled = false;
    el.classList.add('pressed');
  }, { passive: true });

  el.addEventListener('touchmove', (e) => {
    e.stopPropagation();
    if (trackingTouchId === null || !e.changedTouches) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === trackingTouchId) {
        const dx = t.clientX - startX;
        const dy = t.clientY - startY;
        if (dx * dx + dy * dy > TAP_MOVE_TOLERANCE_PX * TAP_MOVE_TOLERANCE_PX) {
          canceled = true;
          el.classList.remove('pressed');
        }
        break;
      }
    }
  }, { passive: true });

  el.addEventListener('touchend', (e) => {
    e.stopPropagation();
    if (trackingTouchId === null || !e.changedTouches) return;
    let matched = false;
    for (let i = 0; i < e.changedTouches.length; i++) {
      if (e.changedTouches[i].identifier === trackingTouchId) {
        matched = true;
        break;
      }
    }
    if (!matched) return;
    const shouldFire = !canceled;
    clearPressState();
    if (shouldFire) {
      if (e.cancelable) e.preventDefault();
      triggerOnce(e);
    }
  }, { passive: false });

  el.addEventListener('touchcancel', (e) => {
    e.stopPropagation();
    clearPressState();
  }, { passive: true });

  // --- マウス系 4 イベント ---
  el.addEventListener('mousedown', (e) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    trackingMouse = true;
    startX = e.clientX;
    startY = e.clientY;
    canceled = false;
    el.classList.add('pressed');
  });

  el.addEventListener('mousemove', (e) => {
    e.stopPropagation();
    if (!trackingMouse) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (dx * dx + dy * dy > TAP_MOVE_TOLERANCE_PX * TAP_MOVE_TOLERANCE_PX) {
      canceled = true;
      el.classList.remove('pressed');
    }
  });

  el.addEventListener('mouseup', (e) => {
    e.stopPropagation();
    if (!trackingMouse) return;
    const shouldFire = !canceled;
    clearPressState();
    if (shouldFire) {
      triggerOnce(e);
    }
  });

  el.addEventListener('click', (e) => {
    e.stopPropagation();
    // タッチ・マウス直後のゴーストクリックは 350ms デバウンスで遮断しつつキーボード Enter 等を救済
    triggerOnce(e);
  });
}

/* ============================================================================
 * 5. 音量ボタン表示同期・ジョグ方向ドット・HUD 差分更新
 * ========================================================================== */

/**
 * 下段中央の音量ボタン（自前カスタムSVG）の ON/OFF 表示を同期
 * @param {boolean} enabled
 */
export function syncSoundButtonUI(enabled) {
  const isOn = Boolean(enabled);
  if (!uiRefs.btnSound || hudCache.soundOn === isOn) return;
  hudCache.soundOn = isOn;
  uiRefs.btnSound.innerHTML = isOn ? SVG_SOUND_ON : SVG_SOUND_OFF;
  uiRefs.btnSound.classList.toggle('is-on', isOn);
  uiRefs.btnSound.setAttribute('aria-pressed', isOn ? 'true' : 'false');
}

/**
 * 下段中央のリスタートボタン表示／非表示を切替（待機・ロード中は非表示）
 * @param {boolean} visible
 */
export function updateResetButtonVisibility(visible) {
  const show = Boolean(visible);
  if (!uiRefs.btnQuickReset || hudCache.showResetBtn === show) return;
  hudCache.showResetBtn = show;
  uiRefs.btnQuickReset.classList.toggle('is-hidden', !show);
  if (!show) {
    setResetConfirmUI(false);
  }
}

/**
 * 下段中央のリスタートボタンの2タップ確認待機表示（.is-confirm）を差分同期
 * @param {boolean} armed
 */
export function setResetConfirmUI(armed) {
  const isArmed = Boolean(armed);
  if (!uiRefs.btnQuickReset || hudCache.resetConfirm === isArmed) return;
  hudCache.resetConfirm = isArmed;
  uiRefs.btnQuickReset.classList.toggle('is-confirm', isArmed);
  uiRefs.btnQuickReset.setAttribute('aria-pressed', isArmed ? 'true' : 'false');
  uiRefs.btnQuickReset.setAttribute('aria-label', isArmed ? 'もう一度タップでリスタート' : 'リスタート');
}

/**
 * 仮想ジョグ外周の4方向極小ドット（4px）の傾け方向発光を更新（差分のみ・角度比同期）
 * @param {number} mx -1..+1
 * @param {number} my -1..+1
 */
export function setJogDotsState(mx, my) {
  const absMx = Math.abs(mx);
  const absMy = Math.abs(my);

  const up = my > 0.48 && absMy >= absMx * 0.72;
  const down = my < -0.48 && absMy >= absMx * 0.72;
  const left = mx < -0.22 && absMx >= absMy * 0.35;
  const right = mx > 0.22 && absMx >= absMy * 0.35;

  if (up !== jogDotCache.up) {
    jogDotCache.up = up;
    if (uiRefs.jogDotUp) uiRefs.jogDotUp.classList.toggle('is-lit', up);
  }
  if (down !== jogDotCache.down) {
    jogDotCache.down = down;
    if (uiRefs.jogDotDown) uiRefs.jogDotDown.classList.toggle('is-lit', down);
  }
  if (left !== jogDotCache.left) {
    jogDotCache.left = left;
    if (uiRefs.jogDotLeft) uiRefs.jogDotLeft.classList.toggle('is-lit', left);
  }
  if (right !== jogDotCache.right) {
    jogDotCache.right = right;
    if (uiRefs.jogDotRight) uiRefs.jogDotRight.classList.toggle('is-lit', right);
  }
}

/**
 * 上段 HUD とハイパー電池ゲージを前回値キャッシュ比較で差分更新する
 * @param {boolean} [force=false]
 */
export function updateHUD(force = false) {
  if (!isMounted) return;
  if (!force && !gameState.hudDirty) return;
  gameState.hudDirty = false;

  // 1) ステージ＆周回表記（例: L1·25m）
  const meta = STAGE_META[gameState.stageIndex] || STAGE_META[0];
  const stageText = `L${Math.max(1, gameState.loop)}·${meta.code}`;
  if (force || hudCache.stageText !== stageText) {
    hudCache.stageText = stageText;
    if (uiRefs.hudStage) uiRefs.hudStage.textContent = stageText;
  }

  // 2) ライフハート（カスタムSVGの .is-lost トグル）
  const hp = clamp(Math.floor(safeFinite(gameState.hp, 0)), 0, gameState.maxHp);
  if (force || hudCache.hp !== hp) {
    hudCache.hp = hp;
    for (let i = 0; i < uiRefs.heartNodes.length; i++) {
      uiRefs.heartNodes[i].classList.toggle('is-lost', i >= hp);
    }
  }

  // 3) スコア（桁溢れ短縮対応・ゼロ埋め）
  const scoreText = formatScore(gameState.score, true);
  if (force || hudCache.scoreText !== scoreText) {
    hudCache.scoreText = scoreText;
    if (uiRefs.hudScore) uiRefs.hudScore.textContent = scoreText;
  }

  // 4) ボーナス制限時間（1000以下で警告色）
  const bonusSafe = Math.max(0, Math.floor(safeFinite(gameState.bonusTimer, 0)));
  const bonusText = String(bonusSafe).padStart(4, '0');
  const bonusLow = bonusSafe <= 1000;
  if (force || hudCache.bonusText !== bonusText) {
    hudCache.bonusText = bonusText;
    if (uiRefs.hudBonus) uiRefs.hudBonus.textContent = bonusText;
  }
  if (force || hudCache.bonusLow !== bonusLow) {
    hudCache.bonusLow = bonusLow;
    if (uiRefs.hudBonus) uiRefs.hudBonus.classList.toggle('is-low', bonusLow);
  }

  // 5) ハイパー電池 3px ゲージ ＆ 画面枠発光（残り POWER_UP_WARN_SEC 以下で警告点滅同期）
  const powerVisible = gameState.powerTimer > 0 && gameState.phase === 'playing';
  const powerWarning = powerVisible && gameState.powerTimer <= POWER_UP_WARN_SEC;
  const powerPct = powerVisible
    ? Math.round(clamp((gameState.powerTimer / POWER_UP_DURATION) * 100, 0, 100))
    : 0;

  if (force || hudCache.powerVisible !== powerVisible) {
    hudCache.powerVisible = powerVisible;
    if (uiRefs.powerBarWrap) uiRefs.powerBarWrap.classList.toggle('is-visible', powerVisible);
    if (uiRefs.powerFrame) uiRefs.powerFrame.classList.toggle('is-active', powerVisible);
  }
  if (force || hudCache.powerWarning !== powerWarning) {
    hudCache.powerWarning = powerWarning;
    if (uiRefs.powerFrame) uiRefs.powerFrame.classList.toggle('is-warning', powerWarning);
  }
  if (powerVisible && (force || hudCache.powerPct !== powerPct)) {
    hudCache.powerPct = powerPct;
    if (uiRefs.powerBar) uiRefs.powerBar.style.width = `${powerPct}%`;
  }

  // 6) リスタートボタン表示制御（ロード中・待機中は非表示、プレイ以降は表示）
  const showReset = !gameState.isWaitingStart && gameState.phase !== 'loading' && gameState.phase !== 'title';
  updateResetButtonVisibility(showReset);
}

/* ============================================================================
 * 6. オプティカルセンター動的カード配置 ＆ シンプル得点リザルト・バナー制御（第7章 7.3）
 * ========================================================================== */

/**
 * モーダルカードをヘッダー下端・操作デッキ上端・実画面中央（75/25加重）から
 * オプティカルセンターへ動的縦配置する（rAF 多重予約デバウンス付き）
 */
export function scheduleModalCentering() {
  if (!uiRefs.overlayModal || !uiRefs.modalCard || !isModalOpen) return;
  if (modalCenterRafId !== null) return;

  modalCenterRafId = window.requestAnimationFrame(() => {
    modalCenterRafId = null;
    if (!isModalOpen || !uiRefs.overlayModal || !uiRefs.modalCard) return;

    const vh = Math.max(1, viewportState.h || window.innerHeight);
    const headerRect = uiRefs.headerEl ? uiRefs.headerEl.getBoundingClientRect() : null;
    const utilityRect = uiRefs.utilityDock ? uiRefs.utilityDock.getBoundingClientRect() : null;
    const cardRect = uiRefs.modalCard.getBoundingClientRect();

    const safeMinTop = Math.ceil((headerRect ? headerRect.bottom : (viewportState.safeTopPx + 30)) + 12);
    const safeMaxBottom = Math.floor((utilityRect ? utilityRect.top : (vh - viewportState.safeBottomPx - 48)) - 14);
    const cardH = Math.max(120, cardRect.height || 190);

    // プレイ可視領域中央（75%）＋画面全体中央（25%）のオプティカルセンター
    const visualBandCenter = (safeMinTop + safeMaxBottom) * 0.5;
    const screenCenter = vh * 0.5;
    const targetCenterY = visualBandCenter * 0.75 + screenCenter * 0.25;

    const idealTop = Math.round(targetCenterY - cardH * 0.5);
    const maxTop = Math.max(safeMinTop, safeMaxBottom - cardH);
    const clampedTop = clamp(idealTop, safeMinTop, maxTop);

    uiRefs.overlayModal.style.paddingTop = `${clampedTop}px`;
  });
}

/**
 * ゲームオーバー時のシンプル得点リザルトモーダルを表示（GAME OVER＋SCORE＋リトライのみ）
 * @param {number} [score] 表示するスコア（省略時は現在の gameState.score）
 */
export function showGameOverModal(score = gameState.score) {
  if (!uiRefs.overlayModal) return;

  if (modalHideTimerId !== null) {
    window.clearTimeout(modalHideTimerId);
    modalHideTimerId = null;
  }

  isModalOpen = true;
  uiRefs.overlayModal.style.display = 'flex';

  if (uiRefs.modalBadge) {
    uiRefs.modalBadge.textContent = 'GAME OVER';
  }
  if (uiRefs.modalScoreVal) {
    uiRefs.modalScoreVal.textContent = formatScore(score, false);
  }
  if (uiRefs.btnStart) {
    uiRefs.btnStart.textContent = 'もう一度プレイ';
  }

  // 次フレームでフェードイン＆オプティカルセンター算出
  window.requestAnimationFrame(() => {
    if (!isModalOpen || !uiRefs.overlayModal) return;
    uiRefs.overlayModal.classList.remove('is-hidden');
    scheduleModalCentering();
  });
}

/**
 * オーバーレイモーダルを競合安全に閉じる（開閉競合防止ガード付き：第7章 7.3）
 * @param {boolean} [immediate=false]
 */
export function hideModal(immediate = false) {
  if (!uiRefs.overlayModal) return;

  if (modalHideTimerId !== null) {
    window.clearTimeout(modalHideTimerId);
    modalHideTimerId = null;
  }

  isModalOpen = false;
  uiRefs.overlayModal.classList.add('is-hidden');

  if (immediate) {
    uiRefs.overlayModal.style.display = 'none';
    return;
  }

  modalHideTimerId = window.setTimeout(() => {
    modalHideTimerId = null;
    if (!isModalOpen && uiRefs.overlayModal) {
      uiRefs.overlayModal.style.display = 'none';
    }
  }, 260);
}

/**
 * ステージ開始・切替時の短時間バナーを表示
 * @param {number} stageIndex
 * @param {number} loopNum
 * @param {string} [customSub]
 */
export function showStageBanner(stageIndex, loopNum, customSub = '') {
  if (!uiRefs.stageBanner) return;

  if (bannerHideTimerId !== null) {
    window.clearTimeout(bannerHideTimerId);
    bannerHideTimerId = null;
  }

  const meta = STAGE_META[stageIndex] || STAGE_META[0];
  if (uiRefs.stageBannerCode) {
    uiRefs.stageBannerCode.textContent = `LOOP ${Math.max(1, loopNum)} · ${meta.name}`;
  }
  if (uiRefs.stageBannerSub) {
    uiRefs.stageBannerSub.textContent = customSub || meta.shortDesc;
  }

  uiRefs.stageBanner.classList.add('is-visible');
  bannerHideTimerId = window.setTimeout(() => {
    bannerHideTimerId = null;
    if (uiRefs.stageBanner) {
      uiRefs.stageBanner.classList.remove('is-visible');
    }
  }, 2200);
}

/**
 * ステージ遷移バナーを即時非表示
 */
export function hideStageBanner() {
  if (bannerHideTimerId !== null) {
    window.clearTimeout(bannerHideTimerId);
    bannerHideTimerId = null;
  }
  if (uiRefs.stageBanner) {
    uiRefs.stageBanner.classList.remove('is-visible');
  }
}

/* ============================================================================
 * 6.5 デバッグ用 ステージ＆レベル選択パネル制御 API（ENABLE_DEBUG_TOOLS 遮断付）
 * ========================================================================== */

/**
 * デバッグ選択パネルが開いているか返す
 * @returns {boolean}
 */
export function isDebugPanelOpen() {
  return ENABLE_DEBUG_TOOLS && debugPanelOpen;
}

/**
 * デバッグパネル内のステージ・レベル選択ボタン強調表示を同期
 * @param {number} stageIndex 0..3
 * @param {number} loopNum 1..5
 */
export function setDebugSelectionUI(stageIndex, loopNum) {
  if (!ENABLE_DEBUG_TOOLS) return;

  const safeStage = clamp(Math.floor(safeFinite(stageIndex, 0)), 0, 3);
  const safeLevel = clamp(Math.floor(safeFinite(loopNum, 1)), 1, 5);

  for (let i = 0; i < uiRefs.debugStageBtns.length; i++) {
    const btn = uiRefs.debugStageBtns[i];
    const val = parseInt(btn.dataset.debugStage || '0', 10);
    const selected = val === safeStage;
    btn.classList.toggle('is-selected', selected);
    btn.setAttribute('aria-pressed', selected ? 'true' : 'false');
  }

  for (let i = 0; i < uiRefs.debugLevelBtns.length; i++) {
    const btn = uiRefs.debugLevelBtns[i];
    const val = parseInt(btn.dataset.debugLevel || '1', 10);
    const selected = val === safeLevel;
    btn.classList.toggle('is-selected', selected);
    btn.setAttribute('aria-pressed', selected ? 'true' : 'false');
  }
}

/**
 * デバッグ選択パネルを開く
 * @param {number} [stageIndex]
 * @param {number} [loopNum]
 */
export function openDebugPanel(stageIndex, loopNum) {
  if (!ENABLE_DEBUG_TOOLS || !uiRefs.debugPanel) return;

  debugPanelOpen = true;
  if (stageIndex !== undefined || loopNum !== undefined) {
    setDebugSelectionUI(
      stageIndex !== undefined ? stageIndex : gameState.stageIndex,
      loopNum !== undefined ? loopNum : gameState.loop
    );
  }
  uiRefs.debugPanel.classList.remove('is-hidden');
  if (uiRefs.btnDebug) {
    uiRefs.btnDebug.classList.add('is-active');
    uiRefs.btnDebug.setAttribute('aria-expanded', 'true');
  }
}

/**
 * デバッグ選択パネルを閉じる
 */
export function closeDebugPanel() {
  if (!ENABLE_DEBUG_TOOLS || !uiRefs.debugPanel) return;

  debugPanelOpen = false;
  uiRefs.debugPanel.classList.add('is-hidden');
  if (uiRefs.btnDebug) {
    uiRefs.btnDebug.classList.remove('is-active');
    uiRefs.btnDebug.setAttribute('aria-expanded', 'false');
  }
}

/* ============================================================================
 * 7. フローティングスコア予約キュー消費描画（XSS安全・二重回収・上限保護・3D追従）
 * ========================================================================== */

/**
 * 滞在型フローティング要素（is-quip / is-goal-quip / float-heart）の画面座標を毎描画フレーム再投影追従
 * @param {HTMLElement} layer
 */
function updateTrackedFloatPositions(layer) {
  for (let i = activeTrackedFloats.length - 1; i >= 0; i--) {
    const entry = activeTrackedFloats[i];
    if (!entry || !entry.el || entry.el.parentNode !== layer) {
      activeTrackedFloats.splice(i, 1);
      continue;
    }
    const proj = projectWorldToScreen(entry.wx, entry.wy, entry.wz, _floatProjOut);
    if (proj.visible) {
      entry.el.style.left = `${Math.round(proj.x)}px`;
      entry.el.style.top = `${Math.round(proj.y)}px`;
      if (entry.el.style.visibility === 'hidden') {
        entry.el.style.visibility = '';
      }
    } else {
      entry.el.style.visibility = 'hidden';
    }
  }
}

/**
 * Tier 3 が pendingFloatTextQueue へ予約したフローティングテキストを一括生成・描画し、
 * 滞在型ノード（台詞・クリアハート）の3D座標追従を毎描画フレーム更新する
 */
export function flushFloatTextQueue() {
  const layer = uiRefs.floatLayer;
  const count = pendingFloatTextQueue.count;

  if (!layer) {
    if (count > 0) clearFloatTextQueue();
    activeTrackedFloats.length = 0;
    return;
  }

  // 既存の滞在型ノードをカメラズーム・移動へ毎描画フレーム追従させる
  if (activeTrackedFloats.length > 0) {
    updateTrackedFloatPositions(layer);
  }

  if (count <= 0) return;

  for (let i = 0; i < count; i++) {
    const item = pendingFloatTextQueue.items[i];
    if (!item || (!item.text && item.tone !== 'clearheart')) continue;

    // 同時表示数上限を超えた古い要素を間引いてDOM肥大化を防止
    while (layer.childElementCount >= MAX_ACTIVE_FLOAT_NODES && layer.firstElementChild) {
      layer.removeChild(layer.firstElementChild);
    }

    const proj = projectWorldToScreen(item.wx, item.wy, 0.4, _floatProjOut);
    if (!proj.visible) continue;

    const el = document.createElement('div');
    const rawTone = String(item.tone || 'amber').toLowerCase().replace(/[^a-z]/g, '') || 'amber';
    let cleanupMs = 920;
    let shouldTrack = false;

    if (rawTone === 'quippink') {
      el.className = 'float-text tone-pink is-quip';
      el.textContent = item.text;
      cleanupMs = 2250;
      shouldTrack = true;
    } else if (rawTone === 'quiprose') {
      el.className = 'float-text tone-rose is-quip';
      el.textContent = item.text;
      cleanupMs = 2250;
      shouldTrack = true;
    } else if (rawTone === 'goalpink') {
      el.className = 'float-text tone-pink is-goal-quip';
      el.textContent = item.text;
      cleanupMs = 1500;
      shouldTrack = true;
    } else if (rawTone === 'clearheart') {
      el.className = 'float-heart';
      el.innerHTML = SVG_HEART;
      cleanupMs = 1700;
      shouldTrack = true;
    } else {
      const safeTone = escapeHTML(rawTone) || 'amber';
      el.className = `float-text tone-${safeTone}`;
      el.textContent = item.text;
    }

    el.style.left = `${Math.round(proj.x)}px`;
    el.style.top = `${Math.round(proj.y)}px`;

    let trackedEntry = null;
    if (shouldTrack) {
      trackedEntry = { el, wx: item.wx, wy: item.wy, wz: 0.4 };
      activeTrackedFloats.push(trackedEntry);
    }

    let removed = false;
    const cleanup = () => {
      if (removed) return;
      removed = true;
      if (trackedEntry) {
        const idx = activeTrackedFloats.indexOf(trackedEntry);
        if (idx !== -1) activeTrackedFloats.splice(idx, 1);
      }
      if (el.parentNode) el.parentNode.removeChild(el);
    };

    el.addEventListener('animationend', cleanup, { once: true });
    window.setTimeout(cleanup, cleanupMs);
    layer.appendChild(el);
  }

  clearFloatTextQueue();
}

/**
 * 表示中の全フローティングテキストを即時クリア（リトライ・ステージ切替用）
 */
export function clearFloatTexts() {
  clearFloatTextQueue();
  activeTrackedFloats.length = 0;
  if (uiRefs.floatLayer) {
    uiRefs.floatLayer.innerHTML = '';
  }
}

/* ============================================================================
 * 8. 画面サイズ自動取得・自動調節（updateLayout：第7章 7.2 厳守）
 * ========================================================================== */

/**
 * 画面サイズ・セーフエリア・HUD/操作部実測占有帯・3Dレンダラー・カメラを一括同期（完全機種非依存）
 * - キーボード展開中（INPUT / TEXTAREA フォーカス中）は Canvas 潰れ防止のため即スキップ
 * - --safe-top は PlatformDetector.isInAppWebView に応じて 52px / 8px へ厳密分岐
 * @param {{onAfterResize?: (sizeChanged: boolean) => void}} [options]
 * @returns {boolean} 画面サイズが変化した場合 true
 */
export function updateLayout(options = {}) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;

  // キーボード展開中は Canvas を潰さない（第7章 7.2 必須ガード）
  const activeTag = document.activeElement ? document.activeElement.tagName : '';
  if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return false;

  const vv = window.visualViewport;
  const vw = Math.max(1, Math.floor(vv ? vv.width : window.innerWidth));
  const vh = Math.max(1, Math.floor(vv ? vv.height : window.innerHeight));
  const offsetTop = Math.round(vv ? vv.offsetTop : 0);
  const offsetLeft = Math.round(vv ? vv.offsetLeft : 0);
  const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);

  const sizeChanged = Math.abs(vw - viewportState.w) > 1 || Math.abs(vh - viewportState.h) > 1;

  // ルートコンテナを visualViewport へ厳密同期
  if (uiRefs.appRoot) {
    uiRefs.appRoot.style.width = `${vw}px`;
    uiRefs.appRoot.style.height = `${vh}px`;
    uiRefs.appRoot.style.top = `${offsetTop}px`;
    uiRefs.appRoot.style.left = `${offsetLeft}px`;
  }

  // --safe-top / --safe-bottom の環境分岐（GRAVITY WebView 52px vs 通常ブラウザ 8px）
  const rootEl = document.documentElement;
  const topAddPx = PlatformDetector.isInAppWebView ? 52 : 8;
  const safeBottomMin = vh >= 812 ? 24 : 14;
  rootEl.style.setProperty('--safe-top', `calc(env(safe-area-inset-top, 0px) + ${topAddPx}px)`);
  rootEl.style.setProperty('--safe-bottom', `max(${safeBottomMin}px, env(safe-area-inset-bottom, 0px))`);

  // 実測した HUD 下端（topOccPx）・下部操作部最上端（botOccPx）を完全機種非依存で取得（camera.js が参照）
  const rootRect = uiRefs.appRoot ? uiRefs.appRoot.getBoundingClientRect() : null;
  const rootTop = rootRect ? rootRect.top : offsetTop;

  const headerRect = uiRefs.headerEl ? uiRefs.headerEl.getBoundingClientRect() : null;
  const deckRect = uiRefs.controlsDeckEl ? uiRefs.controlsDeckEl.getBoundingClientRect() : null;

  // 上部占有帯（topOccPx）：HUD バー下端の実測位置（GRAVITY ヘッダー・SafeArea を自動内包）
  let measuredTopOcc = 0;
  if (headerRect && headerRect.height > 0) {
    measuredTopOcc = Math.round(headerRect.bottom - rootTop);
  }
  const topFallbackPx = Math.round(clamp(topAddPx + 30, vh * 0.06, vh * 0.22));
  let topOccPx;
  if (measuredTopOcc > 0 && measuredTopOcc < vh * 0.45) {
    topOccPx = measuredTopOcc;
    lastValidTopOccPx = topOccPx;
  } else if (lastValidTopOccPx > 0 && lastValidTopOccPx < vh * 0.45) {
    topOccPx = lastValidTopOccPx;
  } else {
    topOccPx = topFallbackPx;
  }

  // 下部占有帯（botOccPx）：下部操作部（デッキ・ジョグ・パンチ・ジャンプ・ユーティリティ）で最も上にある要素の上端を実測
  const bottomCandidates = [
    uiRefs.controlsDeckEl,
    uiRefs.jogZone,
    uiRefs.jogBase,
    uiRefs.rightControls,
    uiRefs.btnPunch,
    uiRefs.btnJump,
    uiRefs.utilityDock
  ];
  let minBottomElTop = Infinity;
  for (let i = 0; i < bottomCandidates.length; i++) {
    const el = bottomCandidates[i];
    if (!el) continue;
    const rect = el.getBoundingClientRect();
    if (rect.height > 0 && rect.width > 0) {
      const relTop = rect.top - rootTop;
      if (relTop > vh * 0.45 && relTop < minBottomElTop) {
        minBottomElTop = relTop;
      }
    }
  }
  const measuredBotOcc = Number.isFinite(minBottomElTop) ? Math.round(vh - minBottomElTop) : 0;
  const botFallbackPx = Math.round(clamp(136 + safeBottomMin, vh * 0.14, vh * 0.25));
  let botOccPx;
  if (measuredBotOcc > 0 && measuredBotOcc < vh * 0.45) {
    botOccPx = measuredBotOcc;
    lastValidBotOccPx = botOccPx;
  } else if (lastValidBotOccPx > 0 && lastValidBotOccPx < vh * 0.45) {
    botOccPx = lastValidBotOccPx;
  } else {
    botOccPx = botFallbackPx;
  }

  viewportState.w = vw;
  viewportState.h = vh;
  viewportState.dpr = dpr;
  viewportState.topOccPx = topOccPx;
  viewportState.botOccPx = botOccPx;
  viewportState.safeTopPx = headerRect && headerRect.height > 0
    ? Math.max(0, Math.round(headerRect.top - rootTop))
    : topAddPx;
  viewportState.topHudH = headerRect && headerRect.height > 0 ? Math.round(headerRect.height) : 30;
  viewportState.bottomDeckH = deckRect && deckRect.height > 0 ? Math.round(deckRect.height) : 136;
  viewportState.safeBottomPx = safeBottomMin;

  // Three.js カメラ ＆ レンダラー同期（レンダラー/カメラ参照・サイズ・DPR 変化時のみ実行し不要な setSize を防止）
  if (world3D.renderer && world3D.camera) {
    const needRendererSync =
      rendererLayoutCache.renderer !== world3D.renderer ||
      rendererLayoutCache.camera !== world3D.camera ||
      rendererLayoutCache.w !== vw ||
      rendererLayoutCache.h !== vh ||
      rendererLayoutCache.dpr !== dpr;

    if (needRendererSync) {
      rendererLayoutCache.renderer = world3D.renderer;
      rendererLayoutCache.camera = world3D.camera;
      rendererLayoutCache.w = vw;
      rendererLayoutCache.h = vh;
      rendererLayoutCache.dpr = dpr;
      world3D.camera.aspect = vw / Math.max(1, vh);
      world3D.camera.updateProjectionMatrix();
      world3D.renderer.setPixelRatio(dpr);
      world3D.renderer.setSize(vw, vh, false);
    }
  }

  if (isModalOpen) {
    scheduleModalCentering();
  }

  if (typeof options.onAfterResize === 'function') {
    options.onAfterResize(sizeChanged);
  }

  return sizeChanged;
}