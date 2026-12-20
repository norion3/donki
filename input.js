/**
 * input.js
 * @version v1.9 (Context-Dependent Snap Boundary by Ladder Context - Phase 2)
 * @changes
 *   - 文脈依存スナップ（案A-2）Phase 2: 支配軸スナップの実効境界をはしご文脈で切り替える。player_ctrl.js（v1.23）が公開する文脈フラグ ladderCtxUp / ladderCtxDown を倒し方向（ny の符号）で参照し、文脈ありは現行境界 JOG_SNAP_BOUNDARY_DEG（50°）、平地は新規定数 JOG_SNAP_BOUNDARY_FLAT_DEG（40°・上下共用）とする（入り／離脱オフセットは文脈・方向共通で、平地は入り <40°／離脱 >45°）。平地の斜め上・斜め下 45° は横移動になって歩行が止まらず、はしご付近では現行どおり斜めで吸着する。実効境界が変化した瞬間（フラグの立ち上がり・立ち下がり／スティックを縦のまま上下半分へ回し込み参照フラグが切り替わったとき）に限り、主軸を中立規則で再判定して 40〜50° の粘着帯を残さない。はしご昇降中は両フラグ常時 ON のため現行と完全同一
 *   - 仮想ジョグ受付の上下展開（案B・受付分離）: #jog-zone の表示・実測 rect・botOccPx・カメラは一切変えず、タッチ受付判定だけを上下に広い「展開矩形」（上 +JOG_ACCEPT_EXPAND_UP_PX 15px／下 +JOG_ACCEPT_EXPAND_DOWN_PX 11px、帯別分岐なしの一元定数）へ分離した。標準帯で表示円外側マージンが上 15+15=30px・下 19+11=30px になり、真上・真下の表示外 +20/+30px タップでもジョグが開始する。展開矩形は refreshInputRects() でゾーン実測 rect から算出してキャッシュし、下端は画面下端から JOG_ACCEPT_SCREEN_BOTTOM_GAP_PX（10px）以上空けるようクランプする。開始判定は document キャプチャ段で、canAcceptGameplayInput() gate と他要素 target 除外（#utility-dock／#btn-debug／#debug-panel／#overlay-modal／button・[role="button"]・.action-btn 等）を通し、単一指追跡・幽霊タッチ ID 自己修復を含む既存の開始経路（beginJogAt）へ合流する。マウス経路も同一判定に揃えた。横方向の受付・ドラッグ中の追跡・入力写像は従来どおり（開始は touchstart／mousedown のみ）
 *   - 主軸切替ヒステリシスの非対称化: 横→縦の切替を θ < JOG_SNAP_BOUNDARY_DEG − JOG_SNAP_ENTER_Y_OFFSET_DEG（50° − 0° ＝ 50°、公称境界そのもの）へ寄せ、歩行中から斜め上 46〜50° へ倒しても縦主軸へ切り替わってはしごを掴めるようにした。縦→横の離脱は θ > JOG_SNAP_BOUNDARY_DEG + JOG_SNAP_EXIT_Y_OFFSET_DEG（50° + 5° ＝ 55°）のまま維持し、掴んだ後のブレ耐性は現行どおり。入り 50°／離脱 55° の 5° 帯が発振防止帯として働く。中立（主軸なし）からの判定は従来どおり θ ≤ 50° で縦。旧 JOG_SNAP_HYSTERESIS_DEG（±5° 対称）は廃止し、縦入りオフセット（JOG_SNAP_ENTER_Y_OFFSET_DEG）と横離脱オフセット（JOG_SNAP_EXIT_Y_OFFSET_DEG）を分離して実機で個別に微調整可能な形にした
 *   - 入力補正 A2 Phase 1: 仮想ジョグ出力段へ支配軸スナップ（垂直境界 50°・ヒステリシス ±5°、JOG_SNAP_BOUNDARY_DEG / JOG_SNAP_HYSTERESIS_DEG で調整可）を追加し、意図を上下左右の主軸へ確定させて副軸を 0 化。主軸の大きさ（倒し量＝速度）は現行写像のまま保持し、歩行速度・コンベア静止・空中制御のアナログ調整を維持。斜め漏れ（両軸同時出力の帯）を解消し、はしご吸着・しゃがみ・横離脱の意図判定を主軸へ一本化
 *   - ノブ表示へ副軸 35% 減衰（JOG_KNOB_SUB_AXIS_ATTEN）のソフト十字ガイドを追加。4 方向ドットはスナップ後値で純十字点灯（setJogDotsState は従来どおり）。主軸状態 jogPrimaryAxis はデッドゾーン・cancelJog・resetInputState で null 化
 *   - 仮想ジョグを固定中心ベース＋ステートレス GPU transform ソフト追従方式（JOG_DEADZONE_PX = 4.0・JOG_EFFECTIVE_MAX_PX = 28.0・JOG_SOFT_FOLLOW_MAX_PX = 12.0）へ変更し、再タッチ時の初動引っかかり・画面左端詰まり・原点ドリフトを解消
 *   - refreshInputRects() へ現在の追従シフト量（jogShiftX / jogShiftY）の逆補正による固定中心算出を追加し、beginJogAt() の毎タッチ同期リフローをキャッシュ未初期化時のみへ撤廃
 *   - ジョグ・ジャンプ・パンチ全 3 系統の touchstart へ、追跡中 ID が e.touches に存在しない場合に自動解放して新規タッチを受理する幽霊タッチ ID 自己修復ガードを追加
 *
 * Tier 4 入力モジュール：iOS WebKit 最適化マルチタッチ入力・ジェスチャー遮断・安全キャンセル制御
 */

import { clamp, safeFinite } from './constants.js?v=1';
import {
  gameState,
  player,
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

/** 仮想ジョグの円形デッドゾーン（px）・軸別クロストークデッドゾーン・有効ストローク・GPU ソフト追従上限 */
const JOG_DEADZONE_PX = 4.0;
const JOG_AXIS_DEADZONE = 0.14;
const JOG_EFFECTIVE_MAX_PX = 28.0;
const JOG_EFFECTIVE_RATIO = 0.70;
const JOG_SOFT_FOLLOW_MAX_PX = 12.0;

/** 支配軸スナップ: 垂直境界（度）・縦入りオフセット（度、横→縦は境界−この値）・横離脱オフセット（度、縦→横は境界＋この値）・ノブ副軸減衰率（実機感触で微調整可） */
const JOG_SNAP_BOUNDARY_DEG = 50;
const JOG_SNAP_ENTER_Y_OFFSET_DEG = 0;
const JOG_SNAP_EXIT_Y_OFFSET_DEG = 5;
/** 文脈依存スナップ（案A-2）: 平地文脈（はしご吸着が成立しない場所）での垂直境界（度・上下共用）。はしご文脈では JOG_SNAP_BOUNDARY_DEG を使う */
const JOG_SNAP_BOUNDARY_FLAT_DEG = 40;
const JOG_KNOB_SUB_AXIS_ATTEN = 0.35;

/** 受付展開（案B）: 表示・占有計算は不変のままタッチ受付だけをゾーン上下へ広げる展開量（px）。標準帯で表示円外側マージンが上 30px（既存 15 + 15）・下 30px（既存 19 + 11）になる量を帯別分岐なしで一元定数化 */
const JOG_ACCEPT_EXPAND_UP_PX = 15.0;
const JOG_ACCEPT_EXPAND_DOWN_PX = 11.0;
/** 展開矩形の下端は画面下端からこの px 以上空ける（ホームジェスチャ競合回避の下限） */
const JOG_ACCEPT_SCREEN_BOTTOM_GAP_PX = 10.0;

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

/** 仮想ジョグの現在出力・GPU ソフト追従シフト量 */
let jogShiftX = 0;
let jogShiftY = 0;
let jogMoveX = 0;
let jogMoveY = 0;

/** 支配軸スナップの現在主軸（'x' | 'y' | null。デッドゾーン・キャンセル・リセットで null 化） */
let jogPrimaryAxis = null;

/** 前回スナップ判定で使った実効境界（度）。文脈切替の瞬間を検出して中立規則で再判定するために保持（主軸と同じ場所で null 化） */
let jogSnapBoundaryDeg = null;

/** getBoundingClientRect() キャッシュ（リサイズ時および未初期化時のみ更新・毎タッチ同期リフロー撤廃） */
const jogRectCache = {
  left: 0,
  top: 0,
  width: 152,
  height: 140,
  baseCenterX: 76,
  baseCenterY: 72,
  baseSize: 106,
  knobSize: 46,
  visualMaxRadius: 32,
  effectiveRadius: 28,
  acceptLeft: 0,
  acceptTop: 0,
  acceptRight: 0,
  acceptBottom: 0,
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
 * 3. getBoundingClientRect() キャッシュ更新（追従シフト逆補正付・第7章 7.4 厳守）
 * ========================================================================== */

/**
 * 仮想ジョグ領域の固定中心座標・半径キャッシュを更新する
 * ※リサイズ時（updateLayout 完了後）およびキャッシュ未初期化時のみ呼び出し、move 中および通常タッチ開始時は一切呼ばない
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
  const baseRect = baseEl ? baseEl.getBoundingClientRect() : null;

  const left = safeFinite(rect.left, 0);
  const top = safeFinite(rect.top, 0);
  const width = Math.max(60, safeFinite(rect.width, 152));
  const height = Math.max(60, safeFinite(rect.height, 140));

  const baseSize = (baseEl && baseEl.offsetWidth > 0)
    ? baseEl.offsetWidth
    : (baseRect && baseRect.width > 0 ? baseRect.width : 106);
  const knobSize = (knobEl && knobEl.offsetWidth > 0) ? knobEl.offsetWidth : 46;
  const rawMaxRadius = Math.max(24, (baseSize - knobSize) * 0.5 + 11);
  const effectiveRadius = Math.max(
    JOG_DEADZONE_PX + 8,
    Math.min(JOG_EFFECTIVE_MAX_PX, rawMaxRadius * JOG_EFFECTIVE_RATIO)
  );
  const visualMaxRadius = Math.min(rawMaxRadius, effectiveRadius + 4.0);

  // ドラッグ中のリサイズでも固定中心がズレないよう現在の追従シフト量 (jogShiftX, jogShiftY) を逆補正
  const hasBaseRect = Boolean(baseRect && baseRect.width > 0 && baseRect.height > 0);
  const baseCenterX = hasBaseRect
    ? safeFinite(baseRect.left + baseRect.width * 0.5 - jogShiftX, left + width * 0.5)
    : left + width * 0.5;
  const baseCenterY = hasBaseRect
    ? safeFinite(baseRect.top + baseRect.height * 0.5 - jogShiftY, top + height * 0.5)
    : top + height * 0.5;

  jogRectCache.left = left;
  jogRectCache.top = top;
  jogRectCache.width = width;
  jogRectCache.height = height;
  jogRectCache.baseCenterX = baseCenterX;
  jogRectCache.baseCenterY = baseCenterY;
  jogRectCache.baseSize = baseSize;
  jogRectCache.knobSize = knobSize;
  jogRectCache.visualMaxRadius = visualMaxRadius;
  jogRectCache.effectiveRadius = effectiveRadius;

  // 受付展開矩形（案B）: ゾーン実測 rect は不変のまま、受付判定専用に上下だけを展開量分広げる（横はゾーンと同一）。
  // 下端は画面下端から JOG_ACCEPT_SCREEN_BOTTOM_GAP_PX 以上空ける位置でクランプし、ゾーン下端より上へは縮めない。
  const zoneBottom = top + height;
  const expandedBottom = zoneBottom + JOG_ACCEPT_EXPAND_DOWN_PX;
  const viewportH = (typeof window !== 'undefined') ? safeFinite(window.innerHeight, 0) : 0;
  const screenBottomLimit = viewportH > 0 ? viewportH - JOG_ACCEPT_SCREEN_BOTTOM_GAP_PX : expandedBottom;
  jogRectCache.acceptLeft = left;
  jogRectCache.acceptTop = top - JOG_ACCEPT_EXPAND_UP_PX;
  jogRectCache.acceptRight = left + width;
  jogRectCache.acceptBottom = Math.max(zoneBottom, Math.min(expandedBottom, screenBottomLimit));

  jogRectCache.valid = true;
}

/* ============================================================================
 * 4. 仮想ジョグ操作（固定中心ベース＋ステートレス GPU ソフト追従・安全キャンセル）
 * ========================================================================== */

/**
 * ジョグの見た目（ベース追従シフト・ノブ位置・4方向ドット）を CSS 基準のニュートラル位置へ戻す
 */
function resetJogVisual() {
  jogShiftX = 0;
  jogShiftY = 0;
  if (uiRefs.jogBase) {
    uiRefs.jogBase.style.transform = 'translate(-50%, -50%)';
  }
  if (uiRefs.jogKnob) {
    uiRefs.jogKnob.style.transform = 'translate(-50%, -50%)';
  }
  setJogDotsState(0, 0);
}

/**
 * 固定中心基準で方向・強度およびステートレス GPU transform ソフト追従（±12px）を計算適用（リフローゼロ）
 * @param {number} clientX
 * @param {number} clientY
 */
function updateJogFromClientPoint(clientX, clientY) {
  const visualMaxRadius = jogRectCache.visualMaxRadius;
  const effectiveRadius = jogRectCache.effectiveRadius;
  const centerX = jogRectCache.baseCenterX;
  const centerY = jogRectCache.baseCenterY;
  const safeClientX = safeFinite(clientX, centerX);
  const safeClientY = safeFinite(clientY, centerY);

  const dx = safeClientX - centerX;
  const dy = safeClientY - centerY;
  const dist = Math.hypot(dx, dy);

  // ステートレス GPU ソフト追従：visualMaxRadius を超えた分だけ最大 ±12px までベースを滑らか追従（原点ドリフト 0）
  if (dist > visualMaxRadius && dist > 0.0001) {
    const excess = dist - visualMaxRadius;
    const shiftDist = Math.min(JOG_SOFT_FOLLOW_MAX_PX, excess);
    const invDistShift = 1 / dist;
    jogShiftX = dx * invDistShift * shiftDist;
    jogShiftY = dy * invDistShift * shiftDist;
  } else {
    jogShiftX = 0;
    jogShiftY = 0;
  }

  if (uiRefs.jogBase) {
    if (jogShiftX === 0 && jogShiftY === 0) {
      uiRefs.jogBase.style.transform = 'translate(-50%, -50%)';
    } else {
      const rsx = Math.round(jogShiftX * 10) / 10;
      const rsy = Math.round(jogShiftY * 10) / 10;
      uiRefs.jogBase.style.transform = `translate(calc(-50% + ${rsx}px), calc(-50% + ${rsy}px))`;
    }
  }

  // 厳格計算順序：①円形デッドゾーン(4.0px) → ②完全リニア正規化(m^1.0) → ③正方形連続写像 → ④軸別デッドゾーン(±0.14) → ⑤大きさ乗算 → ⑥支配軸スナップ（副軸 0 化・主軸量保持）
  if (dist <= JOG_DEADZONE_PX) {
    jogPrimaryAxis = null;
    jogSnapBoundaryDeg = null;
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

    // 支配軸スナップ：垂直からの角度で主軸を確定（非対称ヒステリシス：横→縦は境界そのもの、縦→横は境界 +5° で切替チラつき防止）。
    // 主軸成分は現行写像のまま保持し（ヒステリシス過剰帯では写像成分で滑らかに減衰）、副軸のみ 0 化する。
    // 文脈依存境界（案A-2）: 倒し方向側のはしご文脈フラグ（player_ctrl が公開）で実効境界を選ぶ。
    // 文脈あり = JOG_SNAP_BOUNDARY_DEG（現行 50°）／平地 = JOG_SNAP_BOUNDARY_FLAT_DEG（40°）。
    // 実効境界が変化した瞬間（フラグ変化／スティックを縦のまま上下半分へ回し込み参照フラグが切り替わったとき）に
    // 限り、主軸を中立規則で再判定して 40〜50° の粘着帯を残さない。
    const thetaVDeg = Math.atan2(Math.abs(nx), Math.abs(ny)) * (180 / Math.PI);
    const snapCtx = ny >= 0 ? player.ladderCtxUp : player.ladderCtxDown;
    const snapBoundaryDeg = snapCtx ? JOG_SNAP_BOUNDARY_DEG : JOG_SNAP_BOUNDARY_FLAT_DEG;
    if (jogSnapBoundaryDeg !== null && jogSnapBoundaryDeg !== snapBoundaryDeg) {
      jogPrimaryAxis = thetaVDeg <= snapBoundaryDeg ? 'y' : 'x';
    } else if (jogPrimaryAxis === 'y') {
      if (thetaVDeg > snapBoundaryDeg + JOG_SNAP_EXIT_Y_OFFSET_DEG) jogPrimaryAxis = 'x';
    } else if (jogPrimaryAxis === 'x') {
      if (thetaVDeg < snapBoundaryDeg - JOG_SNAP_ENTER_Y_OFFSET_DEG) jogPrimaryAxis = 'y';
    } else {
      jogPrimaryAxis = thetaVDeg <= snapBoundaryDeg ? 'y' : 'x';
    }
    jogSnapBoundaryDeg = snapBoundaryDeg;

    if (jogPrimaryAxis === 'y') {
      jogMoveX = 0;
      jogMoveY = clamp(ay * mag, -1, 1);
    } else {
      jogMoveX = clamp(ax * mag, -1, 1);
      jogMoveY = 0;
    }
  }

  // ノブの視覚位置（ベース中心からの相対座標を visualMaxRadius 内へクランプ描画＋主軸確定時は副軸 35% 減衰のソフト十字ガイド）
  let knobDx = dx - jogShiftX;
  let knobDy = dy - jogShiftY;
  const knobDist = Math.hypot(knobDx, knobDy);
  if (knobDist > visualMaxRadius && knobDist > 0.0001) {
    const scale = visualMaxRadius / knobDist;
    knobDx *= scale;
    knobDy *= scale;
  }
  if (jogPrimaryAxis === 'y') {
    knobDx *= JOG_KNOB_SUB_AXIS_ATTEN;
  } else if (jogPrimaryAxis === 'x') {
    knobDy *= JOG_KNOB_SUB_AXIS_ATTEN;
  }

  if (uiRefs.jogKnob) {
    const rdx = Math.round(knobDx * 10) / 10;
    const rdy = Math.round(knobDy * 10) / 10;
    uiRefs.jogKnob.style.transform = `translate(calc(-50% + ${rdx}px), calc(-50% + ${rdy}px))`;
  }

  syncDirectionalInput();
}

/**
 * 固定中心ベース仮想ジョグの開始処理（キャッシュ未初期化時のみ計測・触れた瞬間 0ms で方向反映）
 * @param {number} clientX
 * @param {number} clientY
 */
function beginJogAt(clientX, clientY) {
  if (!jogRectCache.valid) {
    refreshInputRects();
  }
  const safeClientX = safeFinite(clientX, jogRectCache.baseCenterX);
  const safeClientY = safeFinite(clientY, jogRectCache.baseCenterY);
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
  jogPrimaryAxis = null;
  jogSnapBoundaryDeg = null;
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
  jogPrimaryAxis = null;
  jogSnapBoundaryDeg = null;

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
 * 仮想ジョグ（#jog-zone）へ単一指追跡タッチ＆マウスイベントをバインド（幽霊タッチ ID 自己修復付）
 */
function bindJogControls() {
  const zone = uiRefs.jogZone;
  if (!zone) return;

  zone.addEventListener('touchstart', (e) => {
    lastTouchTimeMs = Date.now();
    if (e.cancelable) e.preventDefault();
    e.stopPropagation();

    if (!canAcceptGameplayInput()) return;
    // 単一操作指追跡＋幽霊タッチ ID 自己修復（画面上に存在しない ID は自動解放して新規タッチを受理）
    if (jogTouchId !== null) {
      if (findTouchById(e.touches, jogTouchId)) return;
      cancelJog();
    }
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
 * 受付展開帯の開始判定で他要素のタッチを奪わないための target 除外判定
 * （ユーティリティドック・デバッグボタン／パネル・モーダル・汎用ボタン類は素通しする）
 * @param {EventTarget|null} target
 * @returns {boolean} 除外対象なら true
 */
function isJogAcceptExcludedTarget(target) {
  if (!target || typeof target.closest !== 'function') return true;
  return Boolean(target.closest(
    'button, [role="button"], input, textarea, select, a, .action-btn, #utility-dock, #btn-debug, #debug-panel, #overlay-modal'
  ));
}

/**
 * 点が受付展開帯（展開矩形のうちゾーン矩形の上下外側）にあるか判定
 * ※ゾーン矩形内は #jog-zone 自身の既存ハンドラが処理するため対象外。横方向はゾーン幅と同一範囲のみ
 * @param {number} clientX
 * @param {number} clientY
 * @returns {boolean}
 */
function isInJogAcceptBand(clientX, clientY) {
  if (!jogRectCache.valid) return false;
  const x = safeFinite(clientX, NaN);
  const y = safeFinite(clientY, NaN);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  if (x < jogRectCache.acceptLeft || x > jogRectCache.acceptRight) return false;
  if (y < jogRectCache.acceptTop || y > jogRectCache.acceptBottom) return false;
  const zoneTop = jogRectCache.top;
  const zoneBottom = jogRectCache.top + jogRectCache.height;
  return y < zoneTop || y > zoneBottom;
}

/**
 * 受付展開帯（ゾーン上下の表示外マージン）からのジョグ開始を document キャプチャ段で拾う（案B）
 * ゾーン内タッチは既存の #jog-zone ハンドラへ委ね、ここでは展開帯のみを既存開始経路 beginJogAt へ合流させる。
 * ドラッグ中の移動はタッチ開始要素（キャンバス等）へ配送されるため window 段で追跡し、
 * ゾーン開始タッチの移動は対象要素判定で除外して二重更新を防ぐ。終了は既存の全指フェイルセーフが担う。
 */
function bindJogExpandedAccept() {
  document.addEventListener('touchstart', (e) => {
    if (!canAcceptGameplayInput()) return;
    if (!jogRectCache.valid) refreshInputRects();
    if (!e.changedTouches || e.changedTouches.length === 0) return;
    const t = e.changedTouches[0];
    if (!isInJogAcceptBand(t.clientX, t.clientY)) return;
    if (isJogAcceptExcludedTarget(e.target)) return;

    lastTouchTimeMs = Date.now();
    if (e.cancelable) e.preventDefault();
    e.stopPropagation();

    // 単一操作指追跡＋幽霊タッチ ID 自己修復（ゾーン側ハンドラと同一規律）
    if (jogTouchId !== null) {
      if (findTouchById(e.touches, jogTouchId)) return;
      cancelJog();
    }
    jogTouchId = t.identifier;
    beginJogAt(t.clientX, t.clientY);
  }, { passive: false, capture: true });

  window.addEventListener('touchmove', (e) => {
    if (jogTouchId === null) return;
    if (uiRefs.jogZone && e.target && uiRefs.jogZone.contains(e.target)) return;
    const t = findTouchById(e.changedTouches, jogTouchId);
    if (!t) return;
    if (e.cancelable) e.preventDefault();
    updateJogFromClientPoint(t.clientX, t.clientY);
  }, { passive: false });

  // PC ブラウザ確認用マウス操作（タッチ経路と同一判定に揃える）
  document.addEventListener('mousedown', (e) => {
    if (isGhostMouseEvent() || e.button !== 0) return;
    if (!canAcceptGameplayInput()) return;
    if (!jogRectCache.valid) refreshInputRects();
    if (!isInJogAcceptBand(e.clientX, e.clientY)) return;
    if (isJogAcceptExcludedTarget(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    jogMouseActive = true;
    beginJogAt(e.clientX, e.clientY);
  }, { capture: true });
}

/**
 * ジャンプ＆パンチボタンへ独立指IDマルチタッチ＆マウスイベントをバインド（幽霊タッチ ID 自己修復付）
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
      if (jumpTouchId !== null) {
        if (findTouchById(e.touches, jumpTouchId)) return;
        cancelJump();
      }
      if (!e.changedTouches || e.changedTouches.length === 0) return;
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
      if (punchTouchId !== null) {
        if (findTouchById(e.touches, punchTouchId)) return;
        cancelPunch();
      }
      if (!e.changedTouches || e.changedTouches.length === 0) return;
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
  bindJogExpandedAccept();
  bindActionButtons();
  bindKeyboardControls();
  bindGlobalCancelFailsafes();
  refreshInputRects();
}