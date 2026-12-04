/**
 * input.js
 * @version v1.3 (Jog Upper Clamping & Window Touch Failsafe Bubbling Fix - Phase 8)
 * @changes
 *   - applySyncedJogOrigin() の上端クランプ minLocalY を Math.min(Math.max(JOG_EDGE_MIN_PX, jogRectCache.baseSize * 0.42), jogRectCache.height * 0.5) へ変更し、上入力 Leash 追従時の 1F 鉄骨へのはみ出しを解消
 *   - bindGlobalCancelFailsafes() の window 側 touchend / touchcancel リスナーを capture: false（バブリング段階）へ変更し、マルチタッチ連打時に各操作ボタンの preventDefault() がスキップされる競合を解消
 *
 * Tier 4 入力モジュール：iOS WebKit 最適化マルチタッチ入力・ジェスチャー遮断・安全キャンセル制御
 */

import { clamp, safeFinite } from './constants.js?v=1';
import {
  gameState,
  inputState,
  resetInputFields
} from './world_state.js?v=1';
import {
  uiRefs,
  setJogDotsState
} from './dom_ui.js?v=1';

/* ============================================================================
 * 1. 定数・内部ステート・Rect キャッシュ（ドラッグ中リフロー撲滅：第7章 7.4）
 * ========================================================================== */

/** 仮想ジョグの円形デッドゾーン（px）・軸別クロストークデッドゾーン・コンパクト有効ストローク */
const JOG_DEADZONE_PX = 4.0;
const JOG_AXIS_DEADZONE = 0.14;
const JOG_EFFECTIVE_MAX_PX = 26.0;
const JOG_EFFECTIVE_RATIO = 0.70;
const JOG_EDGE_MIN_PX = 16.0;
const JOG_EDGE_RIGHT_MARGIN_PX = 28.0;

/** タッチ直後のゴーストマウスイベント遮断窓（ms） */
const GHOST_MOUSE_GUARD_MS = 550;

/** 二重初期化防止フラグ */
let isInputInitialized = false;

/** 最後にタッチイベントを受け取った時刻（ゴーストマウス抑止用） */
let lastTouchTimeMs = 0;

/** 各操作系の独立アクティブ追跡ID（単一指追跡・マルチタッチ干渉防止） */
let jogTouchId = null;
let jogMouseActive = false;
let jumpTouchId = null;
let jumpMouseActive = false;
let punchTouchId = null;
let punchMouseActive = false;

/** 仮想ジョグの現在出力・フローティング原点 */
let jogOriginX = 0;
let jogOriginY = 0;
let jogMoveX = 0;
let jogMoveY = 0;

/** getBoundingClientRect() キャッシュ（リサイズ時およびドラッグ開始時のみ更新） */
const jogRectCache = {
  left: 0,
  top: 0,
  width: 144,
  height: 112,
  baseSize: 98,
  knobSize: 42,
  visualMaxRadius: 39,
  effectiveRadius: 26,
  valid: false
};

/** PC 確認用キーボード押下状態 */
const keyPressedMap = Object.create(null);

/* ============================================================================
 * 2. 内部ヘルパー（プレイ可否・ゴーストマウス判定・方向合成）
 * ========================================================================== */

/**
 * 現在ゲーム操作を受け付けて良い状態か判定（第3章 3.4：開始待機状態の進行停止原則）
 * @returns {boolean}
 */
function canAcceptGameplayInput() {
  return !gameState.isWaitingStart && gameState.phase === 'playing';
}

/**
 * タッチ直後のゴーストマウスイベントかを判定
 * @returns {boolean}
 */
function isGhostMouseEvent() {
  return (Date.now() - lastTouchTimeMs) < GHOST_MOUSE_GUARD_MS;
}

/**
 * テキスト入力要素へフォーカス中か判定（キーボード奪取防止）
 * @returns {boolean}
 */
function isTextInputFocused() {
  const active = document.activeElement;
  if (!active) return false;
  const tag = active.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || active.isContentEditable === true;
}

/**
 * 単位正方形成分へ軸別クロストーク・デッドゾーン（±0.14）を適用し [0..1] へ再正規化
 * @param {number} v -1..+1
 * @returns {number}
 */
function applyAxisDeadzone(v) {
  const av = Math.abs(v);
  if (av <= JOG_AXIS_DEADZONE) return 0;
  const scaled = (av - JOG_AXIS_DEADZONE) / (1 - JOG_AXIS_DEADZONE);
  return v < 0 ? -scaled : scaled;
}

/**
 * 仮想ジョグ値とキーボード値から最終的な inputState.moveX / moveY を同期
 */
function syncDirectionalInput() {
  if (!canAcceptGameplayInput()) {
    inputState.moveX = 0;
    inputState.moveY = 0;
    setJogDotsState(0, 0);
    return;
  }

  let mx = 0;
  let my = 0;

  if (jogTouchId !== null || jogMouseActive) {
    mx = jogMoveX;
    my = jogMoveY;
  } else {
    if (keyPressedMap.ArrowLeft || keyPressedMap.KeyA) mx -= 1;
    if (keyPressedMap.ArrowRight || keyPressedMap.KeyD) mx += 1;
    if (keyPressedMap.ArrowUp || keyPressedMap.KeyW) my += 1;
    if (keyPressedMap.ArrowDown || keyPressedMap.KeyS) my -= 1;
  }

  inputState.moveX = clamp(safeFinite(mx, 0), -1, 1);
  inputState.moveY = clamp(safeFinite(my, 0), -1, 1);
  setJogDotsState(inputState.moveX, inputState.moveY);
}

/* ============================================================================
 * 3. getBoundingClientRect() キャッシュ更新（第7章 7.4 厳守）
 * ========================================================================== */

/**
 * 仮想ジョグ領域の座標・半径キャッシュを更新する
 * ※リサイズ時（updateLayout 完了後）およびジョグ開始時のみ呼び出し、move 中は一切呼ばない
 */
export function refreshInputRects() {
  const zone = uiRefs.jogZone;
  if (!zone) {
    jogRectCache.valid = false;
    return;
  }

  const rect = zone.getBoundingClientRect();
  const baseEl = uiRefs.jogBase;
  const knobEl = uiRefs.jogKnob;

  const baseSize = (baseEl && baseEl.offsetWidth > 0) ? baseEl.offsetWidth : 98;
  const knobSize = (knobEl && knobEl.offsetWidth > 0) ? knobEl.offsetWidth : 42;
  const visualMaxRadius = Math.max(24, (baseSize - knobSize) * 0.5 + 11);
  const effectiveRadius = Math.max(
    JOG_DEADZONE_PX + 8,
    Math.min(JOG_EFFECTIVE_MAX_PX, visualMaxRadius * JOG_EFFECTIVE_RATIO)
  );

  jogRectCache.left = safeFinite(rect.left, 0);
  jogRectCache.top = safeFinite(rect.top, 0);
  jogRectCache.width = Math.max(60, safeFinite(rect.width, 144));
  jogRectCache.height = Math.max(60, safeFinite(rect.height, 112));
  jogRectCache.baseSize = baseSize;
  jogRectCache.knobSize = knobSize;
  jogRectCache.visualMaxRadius = visualMaxRadius;
  jogRectCache.effectiveRadius = effectiveRadius;
  jogRectCache.valid = true;
}

/* ============================================================================
 * 4. 仮想ジョグ操作（開始・移動・終了・安全キャンセル）
 * ========================================================================== */

/**
 * ジョグの見た目（ベース位置・ノブ位置・4方向ドット）を CSS 基準のニュートラル位置へ戻す
 */
function resetJogVisual() {
  if (uiRefs.jogBase) {
    uiRefs.jogBase.style.left = '';
    uiRefs.jogBase.style.top = '';
  }
  if (uiRefs.jogKnob) {
    uiRefs.jogKnob.style.transform = 'translate(-50%, -50%)';
  }
  setJogDotsState(0, 0);
}

/**
 * 論理原点と視覚ベース位置を最小外枠余白＋上端はみ出し防止＋右端ユーティリティ絶縁上限で完全同期設定する
 * @param {number} rawLocalX
 * @param {number} rawLocalY
 */
function applySyncedJogOrigin(rawLocalX, rawLocalY) {
  const minLocalX = Math.min(JOG_EDGE_MIN_PX, jogRectCache.width * 0.5);
  const maxLocalX = Math.max(minLocalX, jogRectCache.width - JOG_EDGE_RIGHT_MARGIN_PX);
  const minLocalY = Math.min(
    Math.max(JOG_EDGE_MIN_PX, jogRectCache.baseSize * 0.42),
    jogRectCache.height * 0.5
  );
  const maxLocalY = Math.max(minLocalY, jogRectCache.height - JOG_EDGE_MIN_PX);

  const localX = clamp(safeFinite(rawLocalX, jogRectCache.width * 0.5), minLocalX, maxLocalX);
  const localY = clamp(safeFinite(rawLocalY, jogRectCache.height * 0.5), minLocalY, maxLocalY);

  jogOriginX = jogRectCache.left + localX;
  jogOriginY = jogRectCache.top + localY;

  if (uiRefs.jogBase) {
    const rlx = Math.round(localX * 10) / 10;
    const rly = Math.round(localY * 10) / 10;
    uiRefs.jogBase.style.left = `${rlx}px`;
    uiRefs.jogBase.style.top = `${rly}px`;
  }
}

/**
 * ポインタ座標から同期Leash・円形デッドゾーン・完全リニア・正方形連続写像・軸別デッドゾーンを計算適用（リフローゼロ）
 * @param {number} clientX
 * @param {number} clientY
 */
function updateJogFromClientPoint(clientX, clientY) {
  const visualMaxRadius = jogRectCache.visualMaxRadius;
  const effectiveRadius = jogRectCache.effectiveRadius;
  const safeClientX = safeFinite(clientX, jogOriginX);
  const safeClientY = safeFinite(clientY, jogOriginY);

  let dx = safeClientX - jogOriginX;
  let dy = safeClientY - jogOriginY;
  let dist = Math.hypot(dx, dy);

  // 視覚最大半径より外側へ大きく振った場合：論理原点と視覚ベースを同期 Leash 追従
  if (dist > visualMaxRadius && dist > 0.0001) {
    const excess = dist - visualMaxRadius;
    const invDistLeash = 1 / dist;
    const nextOriginX = jogOriginX + dx * invDistLeash * excess;
    const nextOriginY = jogOriginY + dy * invDistLeash * excess;
    applySyncedJogOrigin(nextOriginX - jogRectCache.left, nextOriginY - jogRectCache.top);

    dx = safeClientX - jogOriginX;
    dy = safeClientY - jogOriginY;
    dist = Math.hypot(dx, dy);
  }

  // ノブの視覚位置を visualMaxRadius 内へクランプ描画
  let knobDx = dx;
  let knobDy = dy;
  if (dist > visualMaxRadius && dist > 0.0001) {
    const scale = visualMaxRadius / dist;
    knobDx *= scale;
    knobDy *= scale;
  }

  if (uiRefs.jogKnob) {
    const rdx = Math.round(knobDx * 10) / 10;
    const rdy = Math.round(knobDy * 10) / 10;
    uiRefs.jogKnob.style.transform = `translate(calc(-50% + ${rdx}px), calc(-50% + ${rdy}px))`;
  }

  // 厳格計算順序：①円形デッドゾーン(4px) → ②完全リニア正規化(m^1.0) → ③正方形連続写像 → ④軸別デッドゾーン(±0.14) → ⑤大きさ乗算
  if (dist <= JOG_DEADZONE_PX) {
    jogMoveX = 0;
    jogMoveY = 0;
  } else {
    const effectiveSpan = Math.max(1, effectiveRadius - JOG_DEADZONE_PX);
    const clampedDist = Math.min(dist, effectiveRadius);
    const mag = clamp((clampedDist - JOG_DEADZONE_PX) / effectiveSpan, 0, 1);

    const invDist = 1 / Math.max(0.0001, dist);
    const nx = dx * invDist;
    const ny = -dy * invDist; // 上が +1
    const maxAxis = Math.max(Math.abs(nx), Math.abs(ny));
    const sx = maxAxis > 0.0001 ? nx / maxAxis : 0;
    const sy = maxAxis > 0.0001 ? ny / maxAxis : 0;

    const ax = applyAxisDeadzone(sx);
    const ay = applyAxisDeadzone(sy);

    jogMoveX = clamp(ax * mag, -1, 1);
    jogMoveY = clamp(ay * mag, -1, 1);
  }

  syncDirectionalInput();
}

/**
 * フローティング仮想ジョグの開始処理（開始時のみ Rect キャッシュ最新化・論理原点＆視覚ベース完全同期）
 * @param {number} clientX
 * @param {number} clientY
 */
function beginJogAt(clientX, clientY) {
  refreshInputRects();
  const safeClientX = safeFinite(clientX, jogRectCache.left + jogRectCache.width * 0.5);
  const safeClientY = safeFinite(clientY, jogRectCache.top + jogRectCache.height * 0.5);

  applySyncedJogOrigin(safeClientX - jogRectCache.left, safeClientY - jogRectCache.top);
  updateJogFromClientPoint(safeClientX, safeClientY);
}

/**
 * 仮想ジョグの安全キャンセル／終了（誤入力・固着をゼロ化）
 */
function cancelJog() {
  jogTouchId = null;
  jogMouseActive = false;
  jogMoveX = 0;
  jogMoveY = 0;
  resetJogVisual();
  syncDirectionalInput();
}

/* ============================================================================
 * 5. ジャンプ ＆ パンチボタン操作（独立指追跡・中断安全キャンセル）
 * ========================================================================== */

/**
 * ジャンプボタン押下開始
 */
function pressJump() {
  if (!canAcceptGameplayInput()) return;
  if (uiRefs.btnJump) uiRefs.btnJump.classList.add('pressed');
  inputState.jumpPressed = true;
  inputState.jumpHeld = true;
}

/**
 * ジャンプボタン通常離脱
 */
function releaseJump() {
  jumpTouchId = null;
  jumpMouseActive = false;
  if (uiRefs.btnJump) uiRefs.btnJump.classList.remove('pressed');
  inputState.jumpHeld = false;
}

/**
 * ジャンプボタン安全キャンセル（touchcancel / blur 時に先行予約も即破棄）
 */
function cancelJump() {
  jumpTouchId = null;
  jumpMouseActive = false;
  if (uiRefs.btnJump) uiRefs.btnJump.classList.remove('pressed');
  inputState.jumpHeld = false;
  inputState.jumpPressed = false;
}

/**
 * パンチボタン押下開始
 */
function pressPunch() {
  if (!canAcceptGameplayInput()) return;
  if (uiRefs.btnPunch) uiRefs.btnPunch.classList.add('pressed');
  inputState.punchPressed = true;
}

/**
 * パンチボタン通常離脱
 */
function releasePunch() {
  punchTouchId = null;
  punchMouseActive = false;
  if (uiRefs.btnPunch) uiRefs.btnPunch.classList.remove('pressed');
}

/**
 * パンチボタン安全キャンセル（touchcancel / blur 時に遅れ暴発を 0% に遮断）
 */
function cancelPunch() {
  punchTouchId = null;
  punchMouseActive = false;
  if (uiRefs.btnPunch) uiRefs.btnPunch.classList.remove('pressed');
  inputState.punchPressed = false;
}

/* ============================================================================
 * 6. 一括状態リセット（resetInputState：第7章 7.4 必須規格）
 * ========================================================================== */

/**
 * すべてのタッチ追跡ID・マウス状態・キーボード状態・視覚状態・先行予約を完全初期化する
 * リトライ・ステージ遷移・ゲームオーバー・リサイズ・BG離脱時に呼び出す
 */
export function resetInputState() {
  jogTouchId = null;
  jogMouseActive = false;
  jogMoveX = 0;
  jogMoveY = 0;

  jumpTouchId = null;
  jumpMouseActive = false;
  punchTouchId = null;
  punchMouseActive = false;

  for (const code in keyPressedMap) {
    keyPressedMap[code] = false;
  }

  resetInputFields();
  resetJogVisual();
  if (uiRefs.btnJump) uiRefs.btnJump.classList.remove('pressed');
  if (uiRefs.btnPunch) uiRefs.btnPunch.classList.remove('pressed');
}

/* ============================================================================
 * 7. iPhone 誤拡大・長押し・300ms ダブルタップ遮断（第7章 7.1 厳守）
 * ========================================================================== */

/**
 * iOS WebKit の不要ジェスチャー（ピンチ・長押しコンテキスト・300ms ダブルタップ拡大）を遮断
 * ※ button, [role="button"], input, textarea, canvas は必ず除外して UI・連打競合を防ぐ
 */
function bindIOSGestureMask() {
  const prevent = (e) => {
    if (e && e.cancelable) e.preventDefault();
  };

  document.addEventListener('gesturestart', prevent, { passive: false });
  document.addEventListener('gesturechange', prevent, { passive: false });
  document.addEventListener('gestureend', prevent, { passive: false });
  window.addEventListener('contextmenu', prevent, { passive: false });

  let lastTouchEndAt = 0;
  document.addEventListener('touchend', (e) => {
    const now = Date.now();
    const target = e.target && typeof e.target.closest === 'function' ? e.target : null;
    if (
      now - lastTouchEndAt <= 300 &&
      (!target || !target.closest('button, [role="button"], input, textarea, canvas'))
    ) {
      if (e.cancelable) e.preventDefault();
    }
    lastTouchEndAt = now;
  }, { passive: false });
}

/* ============================================================================
 * 8. 仮想ジョグ・アクションボタン・キーボード・フェイルセーフ一括バインド
 * ========================================================================== */

/**
 * TouchList 内から指定 identifier の Touch を高速検索
 * @param {TouchList|null|undefined} touchList
 * @param {number|null} id
 * @returns {Touch|null}
 */
function findTouchById(touchList, id) {
  if (!touchList || id === null) return null;
  for (let i = 0; i < touchList.length; i++) {
    if (touchList[i].identifier === id) {
      return touchList[i];
    }
  }
  return null;
}

/**
 * 仮想ジョグ（#jog-zone）へ単一指追跡タッチ＆マウスイベントをバインド
 */
function bindJogControls() {
  const zone = uiRefs.jogZone;
  if (!zone) return;

  zone.addEventListener('touchstart', (e) => {
    lastTouchTimeMs = Date.now();
    if (e.cancelable) e.preventDefault();
    e.stopPropagation();

    if (!canAcceptGameplayInput()) return;
    // 単一操作指追跡：既に指を追跡中なら 2本目の指を遮断
    if (jogTouchId !== null) return;
    if (!e.changedTouches || e.changedTouches.length === 0) return;

    const t = e.changedTouches[0];
    jogTouchId = t.identifier;
    beginJogAt(t.clientX, t.clientY);
  }, { passive: false });

  zone.addEventListener('touchmove', (e) => {
    if (jogTouchId === null) return;
    const t = findTouchById(e.changedTouches, jogTouchId);
    if (!t) return;
    if (e.cancelable) e.preventDefault();
    e.stopPropagation();
    updateJogFromClientPoint(t.clientX, t.clientY);
  }, { passive: false });

  zone.addEventListener('touchend', (e) => {
    lastTouchTimeMs = Date.now();
    if (jogTouchId === null) return;
    const t = findTouchById(e.changedTouches, jogTouchId);
    if (!t) return;
    if (e.cancelable) e.preventDefault();
    e.stopPropagation();
    cancelJog();
  }, { passive: false });

  zone.addEventListener('touchcancel', (e) => {
    lastTouchTimeMs = Date.now();
    if (jogTouchId === null) return;
    const t = findTouchById(e.changedTouches, jogTouchId);
    if (!t) return;
    e.stopPropagation();
    cancelJog();
  }, { passive: true });

  // PC ブラウザ確認用マウス操作
  zone.addEventListener('mousedown', (e) => {
    if (isGhostMouseEvent() || e.button !== 0) return;
    if (!canAcceptGameplayInput()) return;
    e.preventDefault();
    e.stopPropagation();
    jogMouseActive = true;
    beginJogAt(e.clientX, e.clientY);
  });

  window.addEventListener('mousemove', (e) => {
    if (!jogMouseActive) return;
    if (e.buttons === 0) {
      cancelJog();
      return;
    }
    updateJogFromClientPoint(e.clientX, e.clientY);
  });

  window.addEventListener('mouseup', () => {
    if (jogMouseActive) {
      cancelJog();
    }
  });
}

/**
 * ジャンプ＆パンチボタンへ独立指IDマルチタッチ＆マウスイベントをバインド
 */
function bindActionButtons() {
  const btnJump = uiRefs.btnJump;
  const btnPunch = uiRefs.btnPunch;

  if (btnJump) {
    btnJump.addEventListener('touchstart', (e) => {
      lastTouchTimeMs = Date.now();
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
      if (!canAcceptGameplayInput()) return;
      if (jumpTouchId !== null || !e.changedTouches || e.changedTouches.length === 0) return;
      jumpTouchId = e.changedTouches[0].identifier;
      pressJump();
    }, { passive: false });

    btnJump.addEventListener('touchend', (e) => {
      lastTouchTimeMs = Date.now();
      if (jumpTouchId === null) return;
      if (!findTouchById(e.changedTouches, jumpTouchId)) return;
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
      releaseJump();
    }, { passive: false });

    btnJump.addEventListener('touchcancel', (e) => {
      lastTouchTimeMs = Date.now();
      if (jumpTouchId === null) return;
      if (!findTouchById(e.changedTouches, jumpTouchId)) return;
      e.stopPropagation();
      cancelJump();
    }, { passive: true });

    btnJump.addEventListener('mousedown', (e) => {
      if (isGhostMouseEvent() || e.button !== 0) return;
      if (!canAcceptGameplayInput()) return;
      e.preventDefault();
      e.stopPropagation();
      jumpMouseActive = true;
      pressJump();
    });
  }

  if (btnPunch) {
    btnPunch.addEventListener('touchstart', (e) => {
      lastTouchTimeMs = Date.now();
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
      if (!canAcceptGameplayInput()) return;
      if (punchTouchId !== null || !e.changedTouches || e.changedTouches.length === 0) return;
      punchTouchId = e.changedTouches[0].identifier;
      pressPunch();
    }, { passive: false });

    btnPunch.addEventListener('touchend', (e) => {
      lastTouchTimeMs = Date.now();
      if (punchTouchId === null) return;
      if (!findTouchById(e.changedTouches, punchTouchId)) return;
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
      releasePunch();
    }, { passive: false });

    btnPunch.addEventListener('touchcancel', (e) => {
      lastTouchTimeMs = Date.now();
      if (punchTouchId === null) return;
      if (!findTouchById(e.changedTouches, punchTouchId)) return;
      e.stopPropagation();
      cancelPunch();
    }, { passive: true });

    btnPunch.addEventListener('mousedown', (e) => {
      if (isGhostMouseEvent() || e.button !== 0) return;
      if (!canAcceptGameplayInput()) return;
      e.preventDefault();
      e.stopPropagation();
      punchMouseActive = true;
      pressPunch();
    });
  }

  // マウスボタン枠外離脱フェイルセーフ
  window.addEventListener('mouseup', () => {
    if (jumpMouseActive) releaseJump();
    if (punchMouseActive) releasePunch();
  });
}

/**
 * PC 確認用キーボード入力バインド（INPUT/TEXTAREA フォーカス中は完全非干渉）
 */
function bindKeyboardControls() {
  window.addEventListener('keydown', (e) => {
    if (isTextInputFocused()) return;

    const code = e.code;
    if (
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'Space'
    ) {
      if (e.cancelable) e.preventDefault();
    }

    if (!canAcceptGameplayInput()) return;

    if (!keyPressedMap[code]) {
      if (code === 'Space') {
        inputState.jumpPressed = true;
        inputState.jumpHeld = true;
      } else if (code === 'KeyF' || code === 'KeyJ' || code === 'KeyZ' || code === 'Enter') {
        inputState.punchPressed = true;
      }
    }

    keyPressedMap[code] = true;
    syncDirectionalInput();
  });

  window.addEventListener('keyup', (e) => {
    const code = e.code;
    keyPressedMap[code] = false;
    if (code === 'Space') {
      inputState.jumpHeld = false;
    }
    syncDirectionalInput();
  });
}

/**
 * グローバル安全キャンセル＆フェイルセーフ監視（通知・アプリ切替・指0本検出で固着/誤発射根絶）
 */
function bindGlobalCancelFailsafes() {
  // 画面外で指を離した場合の個別指ID追尾解放（バブリング段階で受け、操作ボタン側の preventDefault を妨害しない）
  window.addEventListener('touchend', (e) => {
    lastTouchTimeMs = Date.now();
    if (jogTouchId !== null && findTouchById(e.changedTouches, jogTouchId)) {
      cancelJog();
    }
    if (jumpTouchId !== null && findTouchById(e.changedTouches, jumpTouchId)) {
      releaseJump();
    }
    if (punchTouchId !== null && findTouchById(e.changedTouches, punchTouchId)) {
      releasePunch();
    }
    // 画面上の指が 0 本になった瞬間の完全安全解放
    if (!e.touches || e.touches.length === 0) {
      if (jogTouchId !== null) cancelJog();
      if (jumpTouchId !== null) releaseJump();
      if (punchTouchId !== null) releasePunch();
    }
  }, { passive: true, capture: false });

  // 操作中断イベント（touchcancel）は必ず誤発射しない専用キャンセルへ委譲（バブリング段階）
  window.addEventListener('touchcancel', (e) => {
    lastTouchTimeMs = Date.now();
    if (jogTouchId !== null && findTouchById(e.changedTouches, jogTouchId)) {
      cancelJog();
    }
    if (jumpTouchId !== null && findTouchById(e.changedTouches, jumpTouchId)) {
      cancelJump();
    }
    if (punchTouchId !== null && findTouchById(e.changedTouches, punchTouchId)) {
      cancelPunch();
    }
    if (!e.touches || e.touches.length === 0) {
      cancelJog();
      cancelJump();
      cancelPunch();
    }
  }, { passive: true, capture: false });

  // アプリ切替・通知割り込み・タブ非表示時は全入力を安全キャンセル（誤発射ゼロ）
  window.addEventListener('blur', resetInputState);
  window.addEventListener('pagehide', resetInputState);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      resetInputState();
    }
  });
}

/* ============================================================================
 * 9. 公開初期化 API（main.js から mountDOM() 完了後に1回だけ呼び出し）
 * ========================================================================== */

/**
 * 全入力制御・iOS ジェスチャーマスク・Rect キャッシュを単一登録で初期化する
 */
export function initInput() {
  if (isInputInitialized) return;
  isInputInitialized = true;

  bindIOSGestureMask();
  bindJogControls();
  bindActionButtons();
  bindKeyboardControls();
  bindGlobalCancelFailsafes();
  refreshInputRects();
}