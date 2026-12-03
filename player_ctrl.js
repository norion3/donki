/**
 * player_ctrl.js
 * @version v1.7 (Takeoff-Y Fall Damage, Elevator Cushion, Invuln Fall/Abyss Protection, Heroine Goal Quips & 100m 6F Auto-Reunion - Phase 5)
 * @changes
 *   - 落下距離判定をジャンプ頂点から離陸点（takeoffY）基準へ統一し、75m 循環エレベーター着地時の落下ダメージを無効化（クッション着地）
 *   - 点滅無敵（invulnTimer > 0）およびハイパー電池無敵（powerTimer > 0）の双方で高所落下ダメージを 0 とし、75m 奈落落下も無傷で直前安全床へ自動復帰するよう統一（triggerTimeoutHit() は isTimeout: true で分離し無敵貫通を維持）
 *   - ゴール時のヒロイン短い英語メッセージ（6種・境界連続禁止シャッフルバッグ・内側自動オフセット・0.25秒遅延）を追加
 *   - 100m 杭全抜き崩落演出（rivet_collapse）に 6F ヒロインのもとへの自動合流（1.65秒待機後に 0.70秒の3次ベジェ中央吹き抜け＋手前 Z アーク跳躍 → 着地瞬間にゴールジェスチャーシーケンサー＆ヒロイン英語メッセージ発火）を実装
 *
 * Tier 3 業務モジュール：プレイヤー移動・アクション・地形ギミック連動・勝敗確定遷移
 */

import {
  PLAYER_MAX_SPEED,
  PLAYER_POWER_SPEED,
  PLAYER_LADDER_SPEED,
  PLAYER_JUMP_VY,
  PLAYER_LADDER_JUMP_VY,
  PLAYER_GRAVITY_NORMAL,
  PLAYER_GRAVITY_SHORT_HOP,
  PLAYER_MAX_FALL_VY,
  PLAYER_HEAD_HEIGHT,
  STAGE_BEAM_THICKNESS,
  PLAYER_FALL_DAMAGE_THRESHOLD,
  ABYSS_Y,
  PLAYER_COYOTE_TIME,
  PLAYER_JUMP_BUFFER_TIME,
  PLAYER_PUNCH_DURATION,
  PLAYER_PUNCH_COOLDOWN,
  PLAYER_INVULN_DURATION,
  POWER_UP_WARN_SEC,
  POWER_UP_ALLOW_JUMP_AND_LADDER,
  AFTERGLOW_GAMEOVER_MS,
  AFTERGLOW_CLEAR_MS,
  AFTERGLOW_RIVET_COLLAPSE_MS,
  RIVET_HOLE_DELAY_SEC,
  SCORE_VALUES,
  clamp,
  safeFinite
} from './constants.js?v=1';

import {
  getFloorY,
  isSolidFloorAt,
  isPointOverPulledRivetHole,
  isLadderConnectedToTop,
  getLadderCurrentTopY
} from './stages.js?v=1';

import {
  gameState,
  player,
  bossCtrl,
  stageRuntime,
  inputState,
  entities,
  workBuffers,
  reportFinalScoreOnce,
  resetInputFields,
  addScore,
  enqueueFloatText,
  recordPlayerSafePoint,
  resolvePlayerRecoveryPoint,
  healPlayerOnLoopClear
} from './world_state.js?v=1';

import { sound } from './audio.js?v=1';
import { THREE } from './materials.js?v=1';
import {
  world3D,
  spawnParticles,
  applyRivetPulledVisual,
  triggerCenterFloorCollapseVisual,
  removeEntityMesh
} from './world.js?v=1';

import {
  expDamp,
  expLerp,
  expLerpAngle,
  clampStageX,
  sanitizeVelocity,
  intersectsPointBox2D
} from './physics.js?v=1';

/* ============================================================================
 * 1. Tier 4 連携コールバック登録（循環参照ゼロ・イベント通知ブリッジ）
 * ========================================================================== */

const callbacks = {
  onGameOverAfterglow: null,
  onStageClearAfterglow: null,
  onRivetCollapseAfterglow: null,
  onForceReleaseInput: null
};

/** はしご途中脱出時の上階天井貫通封鎖対象フロアID（-1 で無効） */
let ladderCeilingBlockFloorIdx = -1;

/** 空中ジャンプ（WalkJump）時のモデルローカル浮き相殺用 Y 視覚オフセット */
let airVisualOffsetY = 0;

/* ============================================================================
 * 1.5 偏らないランダムジェスチャー（シャッフルバッグ＆ゴールシーケンサー）
 * ========================================================================== */

/** 下ボタン用ジェスチャー候補（実在クリップのみ動的採用・Sitting 廃止） */
const DOWN_GESTURE_CANDIDATES = Object.freeze(['Wave', 'Yes', 'No', 'Dance', 'ThumbsUp']);

/** 下ボタン用シャッフルバッグ（セッション中保持しリトライ・ステージ切替でも偏り防止） */
const downGestureBagState = {
  bag: [],
  lastKey: null,
  sig: ''
};

/** 現在再生中の下ボタンジェスチャー名（null で非ジェスチャー中） */
let activeDownGesture = null;

/** ゴール時ランダム演出パターン定義（単独3種＋2段コンボ4種・ヒロイン連動） */
const GOAL_GESTURE_PATTERNS = Object.freeze([
  // 単独パターン（3種）
  Object.freeze({
    id: 'solo_dance',
    player: Object.freeze([
      Object.freeze({ clip: 'Dance', timeScale: 1.0, loop: THREE.LoopRepeat, duration: 0 })
    ]),
    friend: Object.freeze([
      Object.freeze({ clip: 'Dance', timeScale: 1.0, loop: THREE.LoopRepeat, duration: 0 })
    ])
  }),
  Object.freeze({
    id: 'solo_wave',
    player: Object.freeze([
      Object.freeze({ clip: 'Wave', timeScale: 1.0, loop: THREE.LoopRepeat, duration: 0 })
    ]),
    friend: Object.freeze([
      Object.freeze({ clip: 'Wave', timeScale: 1.0, loop: THREE.LoopRepeat, duration: 0 })
    ])
  }),
  Object.freeze({
    id: 'solo_thumbs',
    player: Object.freeze([
      Object.freeze({ clip: 'ThumbsUp', timeScale: 1.0, loop: THREE.LoopRepeat, duration: 0 })
    ]),
    friend: Object.freeze([
      Object.freeze({ clip: 'Dance', timeScale: 1.0, loop: THREE.LoopRepeat, duration: 0 })
    ])
  }),
  // 2段コンボパターン（4種）
  Object.freeze({
    id: 'combo_jump_wave',
    player: Object.freeze([
      Object.freeze({ clip: 'Jump', timeScale: 1.1, loop: THREE.LoopOnce, duration: 0.65 }),
      Object.freeze({ clip: 'Wave', timeScale: 1.0, loop: THREE.LoopRepeat, duration: 0 })
    ]),
    friend: Object.freeze([
      Object.freeze({ clip: 'Yes', timeScale: 1.0, loop: THREE.LoopRepeat, duration: 0.65 }),
      Object.freeze({ clip: 'Wave', timeScale: 1.0, loop: THREE.LoopRepeat, duration: 0 })
    ])
  }),
  Object.freeze({
    id: 'combo_yes_dance',
    player: Object.freeze([
      Object.freeze({ clip: 'Yes', timeScale: 1.05, loop: THREE.LoopOnce, duration: 0.68 }),
      Object.freeze({ clip: 'Dance', timeScale: 1.05, loop: THREE.LoopRepeat, duration: 0 })
    ]),
    friend: Object.freeze([
      Object.freeze({ clip: 'Wave', timeScale: 1.0, loop: THREE.LoopRepeat, duration: 0.68 }),
      Object.freeze({ clip: 'Dance', timeScale: 1.05, loop: THREE.LoopRepeat, duration: 0 })
    ])
  }),
  Object.freeze({
    id: 'combo_thumbs_dance',
    player: Object.freeze([
      Object.freeze({ clip: 'ThumbsUp', timeScale: 1.05, loop: THREE.LoopOnce, duration: 0.80 }),
      Object.freeze({ clip: 'Dance', timeScale: 1.05, loop: THREE.LoopRepeat, duration: 0 })
    ]),
    friend: Object.freeze([
      Object.freeze({ clip: 'Yes', timeScale: 1.0, loop: THREE.LoopRepeat, duration: 0.80 }),
      Object.freeze({ clip: 'Dance', timeScale: 1.05, loop: THREE.LoopRepeat, duration: 0 })
    ])
  }),
  Object.freeze({
    id: 'combo_wave_jump',
    player: Object.freeze([
      Object.freeze({ clip: 'Wave', timeScale: 1.15, loop: THREE.LoopOnce, duration: 0.90 }),
      Object.freeze({ clip: 'Jump', timeScale: 1.0, loop: THREE.LoopRepeat, duration: 0 })
    ]),
    friend: Object.freeze([
      Object.freeze({ clip: 'Dance', timeScale: 1.0, loop: THREE.LoopRepeat, duration: 0.90 }),
      Object.freeze({ clip: 'Wave', timeScale: 1.0, loop: THREE.LoopRepeat, duration: 0 })
    ])
  })
]);

/** ゴール演出用シャッフルバッグ（周回・リトライを跨いで偏り防止） */
const goalGestureBagState = {
  bag: [],
  lastKey: null,
  sig: ''
};

/** ゴール演出シーケンサー実行ステート */
const goalGestureSeq = {
  pattern: null,
  stepIdx: 0,
  elapsed: 0
};

/** ゴール時のヒロイン短い英語メッセージ候補（6種・境界連続禁止シャッフルバッグ） */
const HEROINE_GOAL_QUIPS = Object.freeze([
  'THANK YOU!',
  'MY HERO!',
  'YOU DID IT!',
  'AMAZING!',
  'AWESOME!',
  'YAY!'
]);

const heroineGoalQuipBagState = {
  bag: [],
  lastKey: null,
  sig: ''
};

const heroineGoalQuipState = {
  pending: false,
  delayTimer: 0
};

/** 100m 崩落後の 6F 自動合流演出タイムライン定数＆実行ステート */
const RIVET_REUNION_START_SEC = 1.65;
const RIVET_REUNION_JUMP_DUR = 0.70;

const rivetReunionState = {
  elapsed: 0,
  phase: 'wait',
  startX: 0,
  startY: 0,
  trailTimer: 0
};

/**
 * AnimController 内に指定クリップが実在するか安全判定
 * @param {object|null} animCtrl
 * @param {string} clipName
 * @returns {boolean}
 */
function hasAnimClip(animCtrl, clipName) {
  if (!animCtrl || !animCtrl.actions || !clipName) return false;
  if (typeof animCtrl.actions.has === 'function') {
    return animCtrl.actions.has(clipName);
  }
  return Object.prototype.hasOwnProperty.call(animCtrl.actions, clipName) && Boolean(animCtrl.actions[clipName]);
}

/**
 * Fisher-Yates シャッフル＋境界連続禁止付きシャッフルバッグから 1 要素を抽選
 * @template T
 * @param {{bag: T[], lastKey: string|null, sig: string}} bagState
 * @param {T[]} validItems
 * @param {(item: T) => string} [getKey]
 * @returns {T|null}
 */
function drawFromShuffleBag(bagState, validItems, getKey) {
  if (!Array.isArray(validItems) || validItems.length === 0) return null;
  const keyOf = typeof getKey === 'function' ? getKey : (item) => String(item);

  let sig = '';
  for (let i = 0; i < validItems.length; i++) {
    sig += (i > 0 ? '|' : '') + keyOf(validItems[i]);
  }
  if (bagState.sig !== sig) {
    bagState.sig = sig;
    bagState.bag.length = 0;
  }

  if (bagState.bag.length === 0) {
    for (let i = 0; i < validItems.length; i++) {
      bagState.bag.push(validItems[i]);
    }
    for (let i = bagState.bag.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = bagState.bag[i];
      bagState.bag[i] = bagState.bag[j];
      bagState.bag[j] = tmp;
    }
    const topIdx = bagState.bag.length - 1;
    if (bagState.bag.length > 1 && bagState.lastKey !== null && keyOf(bagState.bag[topIdx]) === bagState.lastKey) {
      const swapIdx = Math.floor(Math.random() * topIdx);
      const tmp = bagState.bag[topIdx];
      bagState.bag[topIdx] = bagState.bag[swapIdx];
      bagState.bag[swapIdx] = tmp;
    }
  }

  const picked = bagState.bag.pop();
  bagState.lastKey = keyOf(picked);
  return picked;
}

/**
 * 下ボタン用の次のランダムジェスチャーを実在クリップのみから偏りなく抽選
 * @returns {string|null}
 */
function drawNextDownGesture() {
  if (!world3D.playerAnim) return null;
  const validClips = [];
  for (let i = 0; i < DOWN_GESTURE_CANDIDATES.length; i++) {
    const name = DOWN_GESTURE_CANDIDATES[i];
    if (hasAnimClip(world3D.playerAnim, name)) {
      validClips.push(name);
    }
  }
  return drawFromShuffleBag(downGestureBagState, validClips);
}

/**
 * プレイヤー現在位置が、同フロアに接続するはしごの上端・下端付近（|x - lad.x| < 0.72）にあるか判定
 * @param {object} stageDef
 * @param {number} floorIdx
 * @param {number} x
 * @returns {boolean}
 */
function isNearAnyFloorLadder(stageDef, floorIdx, x) {
  if (!stageDef || !Array.isArray(stageDef.ladders)) return false;
  const ladders = stageDef.ladders;
  for (let i = 0; i < ladders.length; i++) {
    const lad = ladders[i];
    if (lad.fromFloor !== floorIdx && lad.toFloor !== floorIdx) continue;
    if (Math.abs(x - lad.x) < 0.72) {
      return true;
    }
  }
  return false;
}

/**
 * ゴール演出シーケンサーの指定ステップをプレイヤー＆ヒロインへ再生
 * @param {object} pattern
 * @param {number} stepIdx
 */
function playGoalStep(pattern, stepIdx) {
  if (!pattern) return;
  const pStep = pattern.player[stepIdx];
  if (pStep && world3D.playerAnim) {
    world3D.playerAnim.play(pStep.clip, {
      loop: pStep.loop,
      timeScale: pStep.timeScale,
      fade: stepIdx === 0 ? 0.08 : 0.12,
      force: true
    });
  }
  const fStep = pattern.friend[stepIdx];
  if (fStep && world3D.friendAnim) {
    world3D.friendAnim.play(fStep.clip, {
      loop: fStep.loop,
      timeScale: fStep.timeScale,
      fade: stepIdx === 0 ? 0.08 : 0.12,
      force: true
    });
  }
}

/**
 * ゴール演出シーケンサーをリセット
 */
function resetGoalGestureSequence() {
  goalGestureSeq.pattern = null;
  goalGestureSeq.stepIdx = 0;
  goalGestureSeq.elapsed = 0;
}

/**
 * ゴール時のヒロイン短い英語メッセージ予約をリセット
 */
function resetHeroineGoalQuip() {
  heroineGoalQuipState.pending = false;
  heroineGoalQuipState.delayTimer = 0;
}

/**
 * ゴール時のヒロイン短い英語メッセージを遅延予約
 * @param {number} [delaySec=0.25]
 */
function scheduleHeroineGoalQuip(delaySec = 0.25) {
  heroineGoalQuipState.pending = true;
  heroineGoalQuipState.delayTimer = Math.max(0, safeFinite(delaySec, 0.25));
}

/**
 * 予約中のヒロイン英語メッセージを時間更新し、到達時に内側オフセットで表示
 * @param {number} dt 秒
 */
function updateHeroineGoalQuip(dt) {
  if (!heroineGoalQuipState.pending) return;
  heroineGoalQuipState.delayTimer -= dt;
  if (heroineGoalQuipState.delayTimer > 0) return;

  heroineGoalQuipState.pending = false;
  const stageDef = stageRuntime.stageDef;
  const hr = stageDef ? stageDef.heroine : null;
  if (!hr) return;

  const phrase = drawFromShuffleBag(heroineGoalQuipBagState, HEROINE_GOAL_QUIPS);
  if (!phrase) return;

  const qx = hr.x > 1.2 ? hr.x - 1.35 : hr.x + 1.25;
  const qy = hr.y + 0.58;
  enqueueFloatText(qx, qy, phrase, 'pink');
}

/**
 * 実在クリップのみを含むゴール演出パターン一覧から偏りなく1種を抽選して再生開始
 */
function startGoalGestureSequence() {
  resetGoalGestureSequence();
  if (!world3D.playerAnim) return;

  const validPatterns = [];
  for (let i = 0; i < GOAL_GESTURE_PATTERNS.length; i++) {
    const pat = GOAL_GESTURE_PATTERNS[i];
    let allValid = true;
    for (let j = 0; j < pat.player.length; j++) {
      if (!hasAnimClip(world3D.playerAnim, pat.player[j].clip)) {
        allValid = false;
        break;
      }
    }
    if (allValid && world3D.friendAnim) {
      for (let j = 0; j < pat.friend.length; j++) {
        if (!hasAnimClip(world3D.friendAnim, pat.friend[j].clip)) {
          allValid = false;
          break;
        }
      }
    }
    if (allValid) {
      validPatterns.push(pat);
    }
  }

  const chosen = drawFromShuffleBag(goalGestureBagState, validPatterns, (p) => p.id);
  if (!chosen) return;

  goalGestureSeq.pattern = chosen;
  goalGestureSeq.stepIdx = 0;
  goalGestureSeq.elapsed = 0;
  playGoalStep(chosen, 0);
}

/**
 * ゴール演出シーケンサーの 2 段コンボ遷移を時間更新
 * @param {number} dt 秒
 */
function updateGoalGestureSequence(dt) {
  const pattern = goalGestureSeq.pattern;
  if (!pattern) return;
  const curIdx = goalGestureSeq.stepIdx;
  if (curIdx + 1 >= pattern.player.length) return;

  const curStep = pattern.player[curIdx];
  const holdSec = safeFinite(curStep && curStep.duration, 0);
  if (holdSec <= 0) return;

  goalGestureSeq.elapsed += dt;
  if (goalGestureSeq.elapsed >= holdSec) {
    goalGestureSeq.stepIdx = curIdx + 1;
    goalGestureSeq.elapsed = 0;
    playGoalStep(pattern, goalGestureSeq.stepIdx);
  }
}

/**
 * Tier 4（main.js）からフェーズ遷移・入力解放用コールバックを登録
 * @param {object} nextCallbacks
 */
export function registerPlayerCallbacks(nextCallbacks = {}) {
  callbacks.onGameOverAfterglow =
    typeof nextCallbacks.onGameOverAfterglow === 'function' ? nextCallbacks.onGameOverAfterglow : null;
  callbacks.onStageClearAfterglow =
    typeof nextCallbacks.onStageClearAfterglow === 'function' ? nextCallbacks.onStageClearAfterglow : null;
  callbacks.onRivetCollapseAfterglow =
    typeof nextCallbacks.onRivetCollapseAfterglow === 'function' ? nextCallbacks.onRivetCollapseAfterglow : null;
  callbacks.onForceReleaseInput =
    typeof nextCallbacks.onForceReleaseInput === 'function' ? nextCallbacks.onForceReleaseInput : null;
}

/**
 * 入力を安全に全解放（Tier 4 の input.js 登録済み関数＋共有フィールド両方リセット）
 */
function releaseAllInputsSafe() {
  resetInputFields();
  if (callbacks.onForceReleaseInput) {
    callbacks.onForceReleaseInput();
  }
}

/* ============================================================================
 * 2. パンチ当たり判定ボックス（事前確保バッファ再利用・ゼロアロケーション）
 * ========================================================================== */

/**
 * 現在のパンチ判定ボックスを workBuffers.punchBox へ更新して返す
 * @returns {{active: boolean, x: number, y: number, rx: number, ry: number}}
 */
export function getPunchHitbox() {
  const box = workBuffers.punchBox;
  if (player.punchTimer <= 0 || gameState.phase !== 'playing') {
    box.active = false;
    return box;
  }
  const isPower = gameState.powerTimer > 0;
  box.active = true;
  box.x = player.x + player.facing * 0.72;
  box.y = player.y + 0.55;
  box.rx = isPower ? 1.38 : 1.05;
  box.ry = 0.76;
  return box;
}

/* ============================================================================
 * 3. 安全床記録・障害物回避ダウン位置探索ヘルパー
 * ========================================================================== */

/**
 * 現在位置が復帰先として安全な固体フロア上であれば直前安全床座標を記録
 * @param {object} stageDef
 */
function tryRecordCurrentSafePoint(stageDef) {
  if (!stageDef || !player.grounded || player.onLadder || player.onElevator) return;
  const fl = stageDef.floors[player.currentFloorIdx];
  if (!fl) return;

  // 端ギリギリ・杭穴・崩落中央は除外
  if (!isSolidFloorAt(fl, player.x, entities.rivets, stageRuntime.isCollapsed, -0.32)) return;

  // 杭穴のすぐ際も少し余裕を持たせる
  for (let i = 0; i < entities.rivets.length; i++) {
    const r = entities.rivets[i];
    if (r.pulled && r.floorIdx === fl.id && Math.abs(player.x - r.x) < r.holeHalfWidth + 0.28) {
      return;
    }
  }

  // オイル炉のすぐ横は除外
  for (let i = 0; i < stageDef.furnaces.length; i++) {
    const fn = stageDef.furnaces[i];
    if (fn.floorIdx === fl.id && Math.abs(player.x - fn.x) < 0.85) {
      return;
    }
  }

  // 25m / 75m のボス接触ゾーンは除外
  if (stageDef.boss && stageDef.boss.floorIdx === fl.id && typeof stageDef.boss.hurtMinX === 'number') {
    if (player.x < stageDef.boss.hurtMinX + 0.30) return;
  }

  recordPlayerSafePoint(player.currentFloorIdx, player.x, player.y);
}

/**
 * ダウン演出時にタル・敵・木箱・火の玉・ボスから最も離れた安全な倒れ位置を探索
 * @param {number} fromX
 * @param {number} floorIdx
 * @param {number} knockDir
 * @returns {number}
 */
function findSafeDeathX(fromX, floorIdx, knockDir) {
  const def = stageRuntime.stageDef;
  const fl = (def && def.floors[floorIdx]) ? def.floors[floorIdx] : (def ? def.floors[0] : null);
  if (!fl) return fromX;

  let minX = fl.xMin + 0.55;
  const maxX = fl.xMax - 0.55;
  if (def.boss && def.boss.floorIdx === floorIdx && typeof def.boss.hurtMinX === 'number') {
    minX = Math.max(minX, def.boss.hurtMinX + 0.40);
  }
  if (minX >= maxX) {
    return (fl.xMin + fl.xMax) * 0.5;
  }

  const dir = knockDir >= 0 ? 1 : -1;
  const baseY = getFloorY(fl, clamp(fromX, minX, maxX));

  let bestX = clamp(fromX + dir * 1.40, minX, maxX);
  let bestScore = -Infinity;

  for (let x = minX; x <= maxX + 0.001; x += 0.25) {
    const cx = Math.min(x, maxX);
    if (!isSolidFloorAt(fl, cx, entities.rivets, stageRuntime.isCollapsed, -0.25)) continue;

    const distFromOrigin = Math.abs(cx - fromX);
    if (distFromOrigin < 0.65 || distFromOrigin > 2.75) continue;

    let minObsDist = 4.0;
    for (let i = 0; i < entities.barrels.length; i++) {
      const b = entities.barrels[i];
      if (b.alive && Math.abs(b.y - baseY) < 1.9) {
        const d = Math.abs(cx - b.x);
        if (d < minObsDist) minObsDist = d;
      }
    }
    for (let i = 0; i < entities.enemies.length; i++) {
      const en = entities.enemies[i];
      if (en.alive && Math.abs(en.y - baseY) < 1.9) {
        const d = Math.abs(cx - en.x);
        if (d < minObsDist) minObsDist = d;
      }
    }
    for (let i = 0; i < entities.fireballs.length; i++) {
      const fb = entities.fireballs[i];
      if (fb.alive && Math.abs(fb.y - baseY) < 1.9) {
        const d = Math.abs(cx - fb.x);
        if (d < minObsDist) minObsDist = d;
      }
    }
    for (let i = 0; i < entities.crates.length; i++) {
      const cr = entities.crates[i];
      if (cr.alive && Math.abs(cr.y - baseY) < 1.9) {
        const d = Math.abs(cx - cr.x);
        if (d < minObsDist) minObsDist = d;
      }
    }
    if (def.boss && def.boss.floorIdx === floorIdx) {
      const bd = Math.abs(cx - bossCtrl.x);
      if (bd < minObsDist) minObsDist = bd;
    }

    const dirBonus = ((cx - fromX) * dir > 0) ? 0.45 : 0;
    const distPenalty = Math.abs(distFromOrigin - 1.40) * 0.25;
    const score = Math.min(minObsDist, 2.4) * 2.2 + dirBonus - distPenalty;

    if (score > bestScore) {
      bestScore = score;
      bestX = cx;
    }
  }

  return bestX;
}

/* ============================================================================
 * 4. ダメージ・落下ダメージ復帰・ゲームオーバー確定（公式スコア即時送信）
 * ========================================================================== */

/**
 * プレイヤーを直前安全床へ復帰させる（落下ダメージ／奈落落下専用）
 */
function warpPlayerToSafeRecovery() {
  const safe = resolvePlayerRecoveryPoint();
  player.currentFloorIdx = safe.floorIdx;
  player.x = safe.x;
  player.y = safe.y + 0.04;
  player.z = 0;
  player.vx = 0;
  player.vy = 0;
  player.grounded = true;
  player.onLadder = null;
  player.onElevator = null;
  player.isCrouching = false;
  activeDownGesture = null;
  player.wasFalling = false;
  player.fallStartY = safe.y;
  ladderCeilingBlockFloorIdx = -1;
  airVisualOffsetY = 0;

  if (world3D.playerGroup) {
    world3D.playerGroup.position.set(player.x, player.y, 0);
  }
  spawnParticles(player.x, player.y + 0.5, 0, 0x38bdf8, 12, 4.2);
}

/**
 * ゲームオーバー確定処理（GRAVITY 公式スコアを確定瞬間に 1 回限定で即時送信）
 * @param {number} knockDir
 * @param {boolean} fromAbyss
 */
function finalizeGameOver(knockDir, fromAbyss = false) {
  gameState.phase = 'gameover';
  gameState.isWaitingStart = false;
  gameState.isResultSettled = false;
  gameState.resultSettleTimer = 0;
  gameState.shakeTimer = 0.18;
  gameState.hudDirty = true;

  // 第2章 2.2 絶対厳守：余韻演出を待たず確定瞬間にスナップショットスコアを1回だけ即時送信
  reportFinalScoreOnce();

  if (fromAbyss) {
    warpPlayerToSafeRecovery();
  }

  player.invulnTimer = 0;
  player.onLadder = null;
  player.onElevator = null;
  player.isCrouching = false;
  activeDownGesture = null;
  resetGoalGestureSequence();
  resetHeroineGoalQuip();
  player.punchTimer = 0;
  workBuffers.punchBox.active = false;
  ladderCeilingBlockFloorIdx = -1;
  airVisualOffsetY = 0;

  player.deathTargetX = findSafeDeathX(player.x, player.currentFloorIdx, knockDir || -player.facing);
  player.deathZ = 0.34;
  player.deathDelay = 0.24;
  player.deathAnimStarted = false;
  player.vx = 0;
  player.vy = 3.6;

  if (world3D.playerGroup) {
    world3D.playerGroup.visible = true;
  }
  if (world3D.playerAura) {
    world3D.playerAura.visible = false;
  }

  releaseAllInputsSafe();
  sound.playGameOver();

  if (world3D.playerAnim) {
    world3D.playerAnim.play('Jump', { loop: THREE.LoopOnce, timeScale: 1.1, fade: 0.05, force: true });
  }
  if (world3D.bossAnim) {
    world3D.bossAnim.play('Yes', { loop: THREE.LoopRepeat, force: true });
  }

  // 余韻（Afterglow）タイマーをメインループ visDt 駆動へ移行（デバッグパネル展開中の完全一時停止対応）
  gameState.afterglowTimer = AFTERGLOW_GAMEOVER_MS * 0.001;
}

/**
 * プレイヤー被ダメージ処理（通常接触・高所落下・奈落落下・タイムアウト共通）
 * @param {number} [knockDir=0] ノックバック方向 (+1 / -1)
 * @param {{isFallDamage?: boolean, fromAbyss?: boolean, isTimeout?: boolean, label?: string}} [options]
 */
export function hurtPlayer(knockDir = 0, options = {}) {
  if (gameState.phase !== 'playing') return;

  const isFallDamage = Boolean(options.isFallDamage);
  const fromAbyss = Boolean(options.fromAbyss);
  const isTimeout = Boolean(options.isTimeout);
  const isPower = gameState.powerTimer > 0;

  // 点滅無敵＆ハイパー電池無敵の扱い（タイムアウトのみ無敵貫通）
  if (!isTimeout) {
    if (player.invulnTimer > 0) {
      if (fromAbyss) {
        warpPlayerToSafeRecovery();
      }
      return;
    }
    if (isPower && (isFallDamage || fromAbyss)) {
      if (fromAbyss) {
        warpPlayerToSafeRecovery();
      }
      return;
    }
  }

  stageRuntime.tookDamageInStage = true;
  gameState.hp = Math.max(0, gameState.hp - 1);
  gameState.hudDirty = true;

  if (isFallDamage || fromAbyss) {
    sound.playFallDamage();
    spawnParticles(player.x, Math.max(0, player.y + 0.4), 0, 0xfb7185, 16, 5.2);
    enqueueFloatText(player.x, Math.max(0.6, player.y + 0.4), options.label || 'FALL -1', 'rose');
  } else {
    sound.playHurt();
    spawnParticles(player.x, player.y + 0.5, 0, 0xf43f5e, 14, 5.0);
    enqueueFloatText(player.x, player.y + 0.45, options.label || 'OUCH!', 'rose');
  }

  if (gameState.hp <= 0) {
    finalizeGameOver(knockDir, fromAbyss);
    return;
  }

  // 残ライフあり：落下系は直前安全床へ即時復帰、通常接触はノックバック
  player.invulnTimer = PLAYER_INVULN_DURATION;
  gameState.shakeTimer = 0.24;

  if (isFallDamage || fromAbyss) {
    warpPlayerToSafeRecovery();
  } else {
    player.onLadder = null;
    player.onElevator = null;
    player.isCrouching = false;
    activeDownGesture = null;
    player.vy = 5.4;
    player.vx = (knockDir || -player.facing) * 3.4;
    player.grounded = false;
    player.wasFalling = false;
    player.fallStartY = player.y;
    ladderCeilingBlockFloorIdx = -1;
  }
}

/**
 * アーケード準拠ボーナス制限時間 0 到達時のタイムアウトダメージ
 */
export function triggerTimeoutHit() {
  if (gameState.phase !== 'playing') return;
  player.invulnTimer = 0; // タイムアウトは点滅無敵・ハイパー無敵ともに貫通で確実に1ダメージ
  hurtPlayer(-player.facing, { isFallDamage: true, fromAbyss: false, isTimeout: true, label: 'TIME UP!' });
}

/* ============================================================================
 * 5. ステージクリア ＆ 100m 全杭抜きボス大墜落クリア遷移
 * ========================================================================== */

/**
 * 25m / 50m / 75m 最上階ヒロイン救出クリア遷移
 */
export function triggerStageClear() {
  if (gameState.phase !== 'playing') return;
  const def = stageRuntime.stageDef;
  const hr = def ? def.heroine : null;

  gameState.phase = 'stage_clear';
  gameState.isWaitingStart = false;
  gameState.hudDirty = true;

  // 周回別ステージクリア基礎点 ＋ 有効な残タイムボーナス（タイム切れ再充填時は0、ハイパー2倍対象外）
  const extraLoops = Math.max(0, Math.floor(safeFinite(gameState.loop, 1)) - 1);
  const stageBase = SCORE_VALUES.STAGE_CLEAR_BASE + extraLoops * SCORE_VALUES.STAGE_CLEAR_LOOP_STEP;
  const timeBonus = stageRuntime.timedOutInStage ? 0 : Math.max(0, Math.floor(gameState.bonusTimer));
  const clearBonus = stageBase + timeBonus;
  addScore(clearBonus, player.x, player.y + 0.65, `CLEAR +${clearBonus}!`, 'pink', false);

  // 無傷クリア時：ノーダメージボーナスを2段オフセット位置（wy + 1.25）で加算表示
  if (!stageRuntime.tookDamageInStage) {
    addScore(
      SCORE_VALUES.NO_DAMAGE_BONUS,
      player.x,
      player.y + 1.25,
      `NO DAMAGE +${SCORE_VALUES.NO_DAMAGE_BONUS}!`,
      'emerald',
      false
    );
  }

  sound.playClear(false);
  const fxX = hr ? hr.x : player.x;
  const fxY = (hr ? hr.y : player.y) + 1.0;
  spawnParticles(fxX, fxY, 0, 0xf472b6, 24, 6.2);
  spawnParticles(fxX, fxY, 0, 0xfacc15, 20, 6.2);

  if (bossCtrl.heldMesh) {
    removeEntityMesh(bossCtrl.heldMesh);
    bossCtrl.heldMesh = null;
  }
  bossCtrl.phase = 'idle';

  player.onLadder = null;
  player.onElevator = null;
  player.isCrouching = false;
  activeDownGesture = null;
  player.vx = 0;
  player.vy = 0;
  player.punchTimer = 0;
  workBuffers.punchBox.active = false;
  ladderCeilingBlockFloorIdx = -1;
  airVisualOffsetY = 0;
  if (hr) {
    player.y = hr.y;
  }

  if (world3D.playerGroup) world3D.playerGroup.visible = true;
  if (world3D.playerAura) world3D.playerAura.visible = false;
  releaseAllInputsSafe();

  startGoalGestureSequence();
  scheduleHeroineGoalQuip(0.25);
  if (world3D.bossAnim) world3D.bossAnim.play('Death', { loop: THREE.LoopOnce, force: true });

  gameState.afterglowTimer = AFTERGLOW_CLEAR_MS * 0.001;
}

/**
 * 100m 全8本杭抜き完了 → 中央床崩落＆ボス大墜落 → 6F 自動合流 → 周回クリア遷移
 */
export function triggerRivetCollapseClear() {
  if (gameState.phase !== 'playing') return;

  gameState.phase = 'rivet_collapse';
  gameState.isWaitingStart = false;
  stageRuntime.isCollapsed = true;
  gameState.shakeTimer = 0.42;
  gameState.hudDirty = true;

  // 周回別周回クリア基礎点 ＋ 有効な残タイムボーナス（タイム切れ再充填時は0、ハイパー2倍対象外） ＋ HP+1回復
  const extraLoops = Math.max(0, Math.floor(safeFinite(gameState.loop, 1)) - 1);
  const loopBase = SCORE_VALUES.LOOP_CLEAR_BONUS + extraLoops * SCORE_VALUES.LOOP_CLEAR_LOOP_STEP;
  const timeBonus = stageRuntime.timedOutInStage ? 0 : Math.max(0, Math.floor(gameState.bonusTimer));
  const loopBonus = loopBase + timeBonus;
  addScore(loopBonus, bossCtrl.x, bossCtrl.y + 0.9, `LOOP CLEAR +${loopBonus}!`, 'yellow', false);

  // 無傷クリア時：ノーダメージボーナスを2段オフセット位置（wy + 1.50）で加算表示
  if (!stageRuntime.tookDamageInStage) {
    addScore(
      SCORE_VALUES.NO_DAMAGE_BONUS,
      bossCtrl.x,
      bossCtrl.y + 1.5,
      `NO DAMAGE +${SCORE_VALUES.NO_DAMAGE_BONUS}!`,
      'emerald',
      false
    );
  }
  healPlayerOnLoopClear();

  sound.playClear(true);
  triggerCenterFloorCollapseVisual();

  // ボスを中央崩落落下フェーズへ切り替え
  bossCtrl.phase = 'falling';
  bossCtrl.vy = 2.2;
  bossCtrl.collapseDelay = 0.22;
  bossCtrl.collapseLanded = false;

  spawnParticles(bossCtrl.x, bossCtrl.y + 0.4, 0, 0xf59e0b, 26, 6.8);
  spawnParticles(bossCtrl.x, bossCtrl.y + 0.4, 0, 0xfef08a, 20, 6.2);

  // プレイヤーが中央崩落範囲に居た場合は左右の安全な外枠へスライド退避
  player.onLadder = null;
  player.onElevator = null;
  player.isCrouching = false;
  activeDownGesture = null;
  player.vx = 0;
  player.vy = 0;
  player.punchTimer = 0;
  workBuffers.punchBox.active = false;
  ladderCeilingBlockFloorIdx = -1;
  airVisualOffsetY = 0;
  if (Math.abs(player.x) < 2.25) {
    player.x = player.x < 0 ? -2.95 : 2.95;
  }

  if (world3D.playerGroup) world3D.playerGroup.visible = true;
  if (world3D.playerAura) world3D.playerAura.visible = false;
  releaseAllInputsSafe();

  // 6F 着地後にゴールジェスチャー＆ヒロイン英語メッセージを発火するため初期化
  resetGoalGestureSequence();
  resetHeroineGoalQuip();
  rivetReunionState.elapsed = 0;
  rivetReunionState.phase = 'wait';
  rivetReunionState.startX = player.x;
  rivetReunionState.startY = player.y;
  rivetReunionState.trailTimer = 0;

  if (world3D.playerAnim) {
    const waitClip = hasAnimClip(world3D.playerAnim, 'Yes') ? 'Yes' : 'Idle';
    world3D.playerAnim.play(waitClip, { loop: THREE.LoopRepeat, fade: 0.08, force: true });
  }
  if (world3D.friendAnim) {
    const friendWaitClip = hasAnimClip(world3D.friendAnim, 'Wave') ? 'Wave' : 'Idle';
    world3D.friendAnim.play(friendWaitClip, { loop: THREE.LoopRepeat, fade: 0.08, force: true });
  }
  if (world3D.bossAnim) {
    world3D.bossAnim.play('Jump', { loop: THREE.LoopOnce, timeScale: 0.9, fade: 0.06, force: true });
  }

  gameState.afterglowTimer = AFTERGLOW_RIVET_COLLAPSE_MS * 0.001;
}

/* ============================================================================
 * 6. 100m 光る杭（Rivet）引き抜き判定 ＆ 遅延崩落更新（歩行跨ぎ／パンチ両対応）
 * ========================================================================== */

/**
 * 100m 抜かれた杭の 0.35 秒遅延崩落タイマーを固定物理ステップで更新
 * @param {number} dt 秒
 */
function updateRivetHoleDelays(dt) {
  if (entities.rivets.length === 0) return;
  for (let i = 0; i < entities.rivets.length; i++) {
    const r = entities.rivets[i];
    if (!r.pulled || r.holeOpen !== false) continue;

    r.holeDelay = Math.max(0, safeFinite(r.holeDelay, 0) - dt);
    const plugGroup = world3D.rivetPlugMap ? world3D.rivetPlugMap.get(r.id) : null;

    if (r.holeDelay <= 0) {
      r.holeOpen = true;
      if (plugGroup) {
        plugGroup.visible = false;
      }
      spawnParticles(r.x, r.y - 0.12, 0, 0xfde047, 8, 3.6);
    } else if (plugGroup) {
      // 0.35秒間のプラグ点滅予告（視覚と物理を100%一致）
      plugGroup.visible = Math.floor(r.holeDelay * 24) % 2 === 0;
    }
  }
}

/**
 * プレイヤーの歩行またはパンチによる 100m 杭抜きをチェック・適用
 * @param {object} punchBox
 */
function checkPlayerRivetPull(punchBox) {
  if (entities.rivets.length === 0 || gameState.phase !== 'playing') return;

  for (let i = 0; i < entities.rivets.length; i++) {
    const r = entities.rivets[i];
    if (r.pulled) continue;

    const hitByWalk =
      !player.onLadder &&
      Math.abs(player.x - r.x) < 0.44 &&
      Math.abs(player.y - r.y) < 0.56;

    const hitByPunch =
      punchBox.active &&
      intersectsPointBox2D(r.x, r.y + 0.14, punchBox.x, punchBox.y, punchBox.rx, punchBox.ry);

    if (!hitByWalk && !hitByPunch) continue;

    r.pulled = true;
    stageRuntime.pulledRivetCount += 1;

    const totalRivets = stageRuntime.totalRivetCount || entities.rivets.length;
    const isFinalRivet =
      stageRuntime.totalRivetCount > 0 &&
      stageRuntime.pulledRivetCount >= stageRuntime.totalRivetCount;

    if (isFinalRivet) {
      r.holeOpen = true;
      r.holeDelay = 0;
      applyRivetPulledVisual(r);
    } else {
      // 1〜7本目：ボルト即消失＋床プラグ 0.35 秒遅延崩落で自爆落下を根絶
      r.holeOpen = false;
      r.holeDelay = RIVET_HOLE_DELAY_SEC;
      applyRivetPulledVisual(r);
      const plugGroup = world3D.rivetPlugMap ? world3D.rivetPlugMap.get(r.id) : null;
      if (plugGroup) {
        plugGroup.visible = true;
      }
    }

    sound.playRivetPull();
    spawnParticles(r.x, r.y + 0.18, 0, 0xfef08a, 14, 5.5);
    addScore(
      SCORE_VALUES.RIVET_PULL,
      r.x,
      r.y + 0.35,
      `RIVET ${stageRuntime.pulledRivetCount}/${totalRivets}! +${SCORE_VALUES.RIVET_PULL}`,
      'yellow'
    );

    // 8本すべて抜いたら即座にボス大墜落クリア演出へ
    if (isFinalRivet) {
      triggerRivetCollapseClear();
      return;
    }
  }
}

/* ============================================================================
 * 7. プレイヤー固定物理ステップ更新（updatePlayer）
 * ========================================================================== */

/**
 * プレイヤーの物理移動・アクション・ギミック連動を固定サブステップで更新
 * @param {number} dt 秒（固定サブステップ幅）
 */
export function updatePlayer(dt) {
  if (gameState.phase !== 'playing') return;
  const stageDef = stageRuntime.stageDef;
  if (!stageDef) return;

  const safeDt = clamp(safeFinite(dt, 0), 0, 0.05);
  if (safeDt <= 0) return;

  // 100m 遅延崩落タイマーを床判定と同一ステップで同期更新
  updateRivetHoleDelays(safeDt);

  const mx = clamp(safeFinite(inputState.moveX, 0), -1, 1);
  const my = clamp(safeFinite(inputState.moveY, 0), -1, 1);
  const absMx = Math.abs(mx);
  const absMy = Math.abs(my);
  const simTimeSec = gameState.simTimeSec;
  const isPower = gameState.powerTimer > 0;
  const canJumpAndLadder = !isPower || POWER_UP_ALLOW_JUMP_AND_LADDER;

  // 各種タイマー減算
  if (player.coyoteTimer > 0) player.coyoteTimer = Math.max(0, player.coyoteTimer - safeDt);
  if (player.jumpBufferTimer > 0) player.jumpBufferTimer = Math.max(0, player.jumpBufferTimer - safeDt);
  if (player.punchTimer > 0) player.punchTimer = Math.max(0, player.punchTimer - safeDt);
  if (player.punchCooldown > 0) player.punchCooldown = Math.max(0, player.punchCooldown - safeDt);
  if (player.invulnTimer > 0) player.invulnTimer = Math.max(0, player.invulnTimer - safeDt);

  // ジャンプ先行入力バッファ取り込み
  if (inputState.jumpPressed) {
    inputState.jumpPressed = false;
    if (canJumpAndLadder) {
      player.jumpBufferTimer = PLAYER_JUMP_BUFFER_TIME;
    }
  }

  // パンチ入力取り込み（ジェスチャー中なら即キャンセル＆進行方向へ即向きスナップ）
  if (inputState.punchPressed) {
    inputState.punchPressed = false;
    if (player.punchCooldown <= 0 && !player.onLadder) {
      if (activeDownGesture !== null || player.isCrouching) {
        activeDownGesture = null;
        player.isCrouching = false;
        if (world3D.playerGroup) {
          world3D.playerGroup.rotation.y = player.facing > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
        }
      }
      player.punchTimer = PLAYER_PUNCH_DURATION;
      player.punchCooldown = PLAYER_PUNCH_COOLDOWN;
      sound.playPunch();
      if (world3D.playerAnim) {
        world3D.playerAnim.play('Punch', {
          loop: THREE.LoopOnce,
          timeScale: 1.75,
          fade: 0.05,
          force: true
        });
      }
      player.vx = sanitizeVelocity(player.vx + player.facing * 2.1, 12);
    }
  }

  // --------------------------------------------------------------------------
  // 1) はしごのマグネット吸着チェック（固定＆50m 電動伸縮はしご両対応・角度比ゲート付）
  // --------------------------------------------------------------------------
  if (
    !player.onLadder &&
    canJumpAndLadder &&
    absMy > 0.42 &&
    absMy >= absMx * 0.60 &&
    player.vy <= 1.2
  ) {
    const ladders = stageDef.ladders;
    for (let i = 0; i < ladders.length; i++) {
      const lad = ladders[i];
      if (Math.abs(player.x - lad.x) >= 0.72) continue;

      const curTopY = getLadderCurrentTopY(lad, simTimeSec);
      const topConnected = isLadderConnectedToTop(lad, simTimeSec);

      // 下から上へ登り始める
      if (my > 0.42 && player.y >= lad.yBottom - 0.35 && player.y <= curTopY - 0.20) {
        player.onLadder = lad;
        player.onElevator = null;
        player.grounded = false;
        player.isCrouching = false;
        activeDownGesture = null;
        player.vx = 0;
        player.vy = 0;
        player.wasFalling = false;
        player.fallStartY = player.y;
        ladderCeilingBlockFloorIdx = -1;
        break;
      }

      // 上階から下へ降り始める（伸縮はしごは上端接続中のみ降りられる）
      if (my < -0.42 && topConnected && player.y >= lad.yTop - 0.45 && player.y <= lad.yTop + 0.45) {
        player.onLadder = lad;
        player.onElevator = null;
        player.y = lad.yTop - 0.14;
        player.grounded = false;
        player.isCrouching = false;
        activeDownGesture = null;
        player.vx = 0;
        player.vy = 0;
        player.wasFalling = false;
        player.fallStartY = player.y;
        ladderCeilingBlockFloorIdx = -1;
        break;
      }
    }
  }

  // --------------------------------------------------------------------------
  // 2A) はしご昇降中
  // --------------------------------------------------------------------------
  if (player.onLadder) {
    const lad = player.onLadder;
    const curTopY = getLadderCurrentTopY(lad, simTimeSec);
    const topConnected = isLadderConnectedToTop(lad, simTimeSec);

    player.x = expLerp(player.x, lad.x, 16, safeDt);
    player.y += my * PLAYER_LADDER_SPEED * safeDt;
    player.isCrouching = false;
    activeDownGesture = null;
    player.wasFalling = false;
    player.fallStartY = player.y;

    // 電動伸縮はしごが縮んでいる最中は上端を超えないよう安全クランプ
    if (lad.retractable && !topConnected && player.y > curTopY - 0.18) {
      player.y = Math.max(lad.yBottom, curTopY - 0.18);
    }

    if (player.jumpBufferTimer > 0 && canJumpAndLadder) {
      // はしごからの脱出（50m 未接続伸縮はしごは横飛び降り制限、固定・接続済みも yTop - 0.45u 以下は上階天井強制適用）
      const isDisconnectedRetract = lad.retractable && !topConnected;
      const isBelowTopExitZone = player.y < lad.yTop - 0.45;

      player.onLadder = null;
      player.vx = mx * 4.4;
      player.jumpBufferTimer = 0;
      player.fallStartY = player.y;

      if (isDisconnectedRetract) {
        player.vy = 0;
        player.wasFalling = true;
        ladderCeilingBlockFloorIdx = lad.toFloor;
      } else {
        player.vy = PLAYER_LADDER_JUMP_VY;
        player.wasFalling = false;
        ladderCeilingBlockFloorIdx = isBelowTopExitZone ? lad.toFloor : -1;
        sound.playJump();
        if (world3D.playerAnim) {
          world3D.playerAnim.play('WalkJump', { loop: THREE.LoopOnce, timeScale: 1.2, force: true });
        }
      }
    } else if (topConnected && player.y >= lad.yTop) {
      // 上階へ登り切り
      player.y = lad.yTop;
      player.currentFloorIdx = lad.toFloor;
      player.onLadder = null;
      player.grounded = true;
      player.fallStartY = player.y;
      tryRecordCurrentSafePoint(stageDef);
    } else if (player.y <= lad.yBottom) {
      // 下階へ降り切り
      player.y = lad.yBottom;
      player.currentFloorIdx = lad.fromFloor;
      player.onLadder = null;
      player.grounded = true;
      player.fallStartY = player.y;
      tryRecordCurrentSafePoint(stageDef);
    } else if (topConnected && (lad.yTop - player.y) <= 0.24 && absMx > 0.65 && absMy < 0.30) {
      // 上端付近での横スムーズ離脱（傾斜床の現在X床高へ厳密着地）
      const targetFl = stageDef.floors[lad.toFloor];
      const landY = targetFl ? getFloorY(targetFl, player.x) : lad.yTop;
      player.y = landY;
      player.currentFloorIdx = lad.toFloor;
      player.onLadder = null;
      player.grounded = true;
      player.wasFalling = false;
      player.fallStartY = landY;
      player.facing = mx > 0 ? 1 : -1;
      tryRecordCurrentSafePoint(stageDef);
    } else if ((player.y - lad.yBottom) <= 0.24 && absMx > 0.65 && absMy < 0.30) {
      // 下端付近での横スムーズ離脱（傾斜床の現在X床高へ厳密着地）
      const targetFl = stageDef.floors[lad.fromFloor];
      const landY = targetFl ? getFloorY(targetFl, player.x) : lad.yBottom;
      player.y = landY;
      player.currentFloorIdx = lad.fromFloor;
      player.onLadder = null;
      player.grounded = true;
      player.wasFalling = false;
      player.fallStartY = landY;
      player.facing = mx > 0 ? 1 : -1;
      tryRecordCurrentSafePoint(stageDef);
    }

    if (world3D.playerGroup) {
      world3D.playerGroup.rotation.y = expLerpAngle(world3D.playerGroup.rotation.y, Math.PI, 12, safeDt);
    }
    if (world3D.playerAnim) {
      if (absMy > 0.15) {
        world3D.playerAnim.play('Walking', { timeScale: 1.6 });
      } else {
        world3D.playerAnim.play('Idle');
      }
    }
  }
  // --------------------------------------------------------------------------
  // 2B) 通常移動・コンベア・エレベーター乗車・ジャンプ・着地＆落下ダメージ
  // --------------------------------------------------------------------------
  else {
    const maxSpeed = isPower ? PLAYER_POWER_SPEED : PLAYER_MAX_SPEED;
    const wantDownGesture =
      player.grounded &&
      !player.onElevator &&
      player.punchTimer <= 0 &&
      my < -0.60 &&
      absMy > absMx * 1.45 &&
      !isNearAnyFloorLadder(stageDef, player.currentFloorIdx, player.x);

    if (wantDownGesture) {
      if (activeDownGesture === null) {
        activeDownGesture = drawNextDownGesture();
      }
      player.isCrouching = activeDownGesture !== null;
    } else {
      player.isCrouching = false;
      activeDownGesture = null;
    }

    if (player.isCrouching) {
      player.vx = expDamp(player.vx, 0.78, safeDt);
    } else {
      const targetVx = mx * maxSpeed;
      const accelRate = player.grounded ? 24 : 14;
      player.vx = expLerp(player.vx, targetVx, accelRate, safeDt);
      if (absMx > 0.10) {
        player.facing = mx > 0 ? 1 : -1;
      }
    }

    // 50m 反転コンベアの押し流し速度を算出
    let conveyorVx = 0;
    if (player.grounded && !player.onElevator && stageRuntime.conveyorStates.length > 0) {
      for (let i = 0; i < stageRuntime.conveyorStates.length; i++) {
        const cs = stageRuntime.conveyorStates[i];
        if (cs.floorIdx === player.currentFloorIdx) {
          conveyorVx = cs.dir * cs.speed;
          break;
        }
      }
    }

    if (player.grounded) {
      player.coyoteTimer = PLAYER_COYOTE_TIME;
    }

    // ジャンプ発火
    if (player.jumpBufferTimer > 0 && player.coyoteTimer > 0 && canJumpAndLadder) {
      player.vy = PLAYER_JUMP_VY;
      player.grounded = false;
      player.onElevator = null;
      player.isCrouching = false;
      activeDownGesture = null;
      player.coyoteTimer = 0;
      player.jumpBufferTimer = 0;
      player.wasFalling = false;
      player.fallStartY = player.y;
      ladderCeilingBlockFloorIdx = -1;
      sound.playJump();
      if (world3D.playerAnim) {
        world3D.playerAnim.play('WalkJump', { loop: THREE.LoopOnce, timeScale: 1.2, force: true });
      }
    }

    // 75m 循環エレベーター乗車中の上下追従＆ラップアラウンド安全離脱
    let ridingElev = player.onElevator;
    if (ridingElev) {
      const elevJumpDelta = Math.abs(ridingElev.y - ridingElev.prevY);
      const nearShaftEnd =
        (ridingElev.shaft.dir > 0 && ridingElev.y >= ridingElev.shaft.yMax - 0.30) ||
        (ridingElev.shaft.dir < 0 && ridingElev.y <= ridingElev.shaft.yMin + 0.30);

      if (elevJumpDelta > 1.8 || nearShaftEnd) {
        // 循環端ワープ時は強制離脱して安全に落下判定へ移す
        player.onElevator = null;
        player.grounded = false;
        player.wasFalling = true;
        player.fallStartY = player.y;
        ridingElev = null;
      } else {
        player.y = ridingElev.y;
        player.vy = 0;
        player.grounded = true;
        player.wasFalling = false;
        player.fallStartY = player.y;
      }
    }

    // 落下開始点トラッキング（離陸・踏み外し時点の高さ takeoffY を維持し、ジャンプ頂点へ上書きしない）
    if (!player.grounded) {
      if (player.vy <= 0 && !player.wasFalling) {
        player.wasFalling = true;
      }
    } else {
      player.wasFalling = false;
      player.fallStartY = player.y;
    }

    // 重力適用（エレベーター非乗車中）
    const prevY = player.y;
    if (!ridingElev) {
      const gravity = (!inputState.jumpHeld && player.vy > 1.5)
        ? PLAYER_GRAVITY_SHORT_HOP
        : PLAYER_GRAVITY_NORMAL;
      player.vy = Math.max(PLAYER_MAX_FALL_VY, sanitizeVelocity(player.vy - gravity * safeDt, 20));
      player.y += player.vy * safeDt;
    }

    // 水平移動（コンベア押し流し加算＋タワー幅クランプ）
    player.x = clampStageX(player.x + (player.vx + conveyorVx) * safeDt, 0.35);

    // 乗車中エレベーターから横へ降りたかチェック
    if (ridingElev) {
      if (Math.abs(player.x - ridingElev.x) > ridingElev.halfWidth + 0.22) {
        player.onElevator = null;
        player.grounded = false;
        player.wasFalling = true;
        player.fallStartY = player.y;
        ridingElev = null;
      }
    }

    // ------------------------------------------------------------------------
    // 2.5) 上昇中の天井ヘッドバンプ判定（上階への頭突き出し・鉄骨めり込み防止）
    // ------------------------------------------------------------------------
    if (!ridingElev && player.vy > 0) {
      const floorsForCeil = stageDef.floors;
      for (let i = 0; i < floorsForCeil.length; i++) {
        const fl = floorsForCeil[i];
        if (!isSolidFloorAt(fl, player.x, entities.rivets, stageRuntime.isCollapsed, 0.04)) {
          continue;
        }
        const ceilY = getFloorY(fl, player.x) - STAGE_BEAM_THICKNESS;
        const forceBlockCeil = (ladderCeilingBlockFloorIdx === fl.id);
        const wasUnderCeil = (prevY + PLAYER_HEAD_HEIGHT <= ceilY + 0.15);

        if ((wasUnderCeil || forceBlockCeil) && (player.y + PLAYER_HEAD_HEIGHT > ceilY)) {
          const clampedY = ceilY - PLAYER_HEAD_HEIGHT;
          player.y = forceBlockCeil && !wasUnderCeil
            ? Math.min(player.y, Math.max(prevY, clampedY))
            : clampedY;
          player.vy = 0;
          player.wasFalling = true;
          ladderCeilingBlockFloorIdx = -1;
          break;
        }
      }
    } else if (player.vy <= 0 && ladderCeilingBlockFloorIdx !== -1) {
      ladderCeilingBlockFloorIdx = -1;
    }

    // ------------------------------------------------------------------------
    // 3) 固体フロア着地判定（100m 杭穴・中央崩落・75m 島フロア全対応）
    // ------------------------------------------------------------------------
    let landedOnSolidFloor = false;
    const floors = stageDef.floors;
    for (let i = floors.length - 1; i >= 0; i--) {
      const fl = floors[i];
      if (!isSolidFloorAt(fl, player.x, entities.rivets, stageRuntime.isCollapsed, 0.14)) {
        continue;
      }

      const floorY = getFloorY(fl, player.x);
      const wasOnThisFloor =
        player.grounded &&
        !ridingElev &&
        player.currentFloorIdx === i &&
        Math.abs(player.y - floorY) < 0.46;

      // エレベーターから隣接島フロアへのスムーズな水平移乗
      const steppingOffElevToFloor =
        Boolean(ridingElev) &&
        Math.abs(player.y - floorY) < 0.38 &&
        Math.abs(player.x - ridingElev.x) > ridingElev.halfWidth * 0.75;

      const fallingOntoFloor =
        !ridingElev &&
        player.vy <= 0 &&
        prevY >= floorY - 0.08 &&
        player.y <= floorY + 0.10;

      if (wasOnThisFloor || steppingOffElevToFloor || fallingOntoFloor) {
        const fallDist = (!wasOnThisFloor && !steppingOffElevToFloor && player.wasFalling)
          ? (player.fallStartY - floorY)
          : 0;

        player.y = floorY;
        player.vy = 0;
        player.grounded = true;
        player.onElevator = null;
        player.currentFloorIdx = i;
        player.wasFalling = false;
        player.fallStartY = floorY;
        ladderCeilingBlockFloorIdx = -1;
        landedOnSolidFloor = true;

        // 高所落下ダメージ判定（離陸点基準 >= 2.30 ユニット・点滅無敵＆ハイパー無敵時はノーダメージ）
        if (fallDist >= PLAYER_FALL_DAMAGE_THRESHOLD && !isPower && player.invulnTimer <= 0) {
          hurtPlayer(-player.facing, { isFallDamage: true, fromAbyss: false, label: 'FALL -1' });
          return;
        }

        tryRecordCurrentSafePoint(stageDef);
        break;
      }
    }

    // ------------------------------------------------------------------------
    // 4) 75m 循環エレベーター着地キャッチ判定（クッション着地・落下ダメージ無効）
    // ------------------------------------------------------------------------
    if (!landedOnSolidFloor && !ridingElev && stageRuntime.elevatorPlatforms.length > 0 && player.vy <= 0) {
      const plats = stageRuntime.elevatorPlatforms;
      for (let i = 0; i < plats.length; i++) {
        const plat = plats[i];
        if (Math.abs(plat.y - plat.prevY) > 1.8) continue;
        if (Math.abs(player.x - plat.x) > plat.halfWidth + 0.20) continue;

        if (prevY >= plat.prevY - 0.26 && player.y <= plat.y + 0.16) {
          player.y = plat.y;
          player.vy = 0;
          player.grounded = true;
          player.onElevator = plat;
          player.wasFalling = false;
          player.fallStartY = plat.y;
          ladderCeilingBlockFloorIdx = -1;
          break;
        }
      }
    }

    if (!landedOnSolidFloor && !player.onElevator) {
      player.grounded = false;
    }

    // ------------------------------------------------------------------------
    // 5) 奈落落下（75m Y < -1.0）＆ 最下段床抜け安全クランプ
    // ------------------------------------------------------------------------
    if (stageDef.hasAbyss) {
      if (player.y < ABYSS_Y) {
        hurtPlayer(-player.facing, { isFallDamage: true, fromAbyss: true, label: 'FALL -1' });
        return;
      }
    } else if (player.y < 0) {
      // 1F は常に地面（25m/50m/100m）
      const floor0 = stageDef.floors[0];
      const f0Y = floor0 ? getFloorY(floor0, player.x) : 0;
      const fallDist = player.wasFalling ? (player.fallStartY - f0Y) : 0;
      player.y = f0Y;
      player.vy = 0;
      player.grounded = true;
      player.currentFloorIdx = 0;
      player.wasFalling = false;
      player.fallStartY = f0Y;
      ladderCeilingBlockFloorIdx = -1;

      if (fallDist >= PLAYER_FALL_DAMAGE_THRESHOLD && !isPower && player.invulnTimer <= 0) {
        hurtPlayer(-player.facing, { isFallDamage: true, fromAbyss: false, label: 'FALL -1' });
        return;
      }
      tryRecordCurrentSafePoint(stageDef);
    }

    // 100m 杭穴の真上に立っていた場合は即座に穴へ落とす
    if (
      player.grounded &&
      !player.onElevator &&
      isPointOverPulledRivetHole(player.currentFloorIdx, player.x, entities.rivets)
    ) {
      player.grounded = false;
      player.wasFalling = true;
      player.fallStartY = player.y;
    }

    if (!player.grounded || player.onElevator || player.punchTimer > 0) {
      player.isCrouching = false;
      activeDownGesture = null;
    }

    // 向き・アニメーション更新（ジェスチャー中はカメラ正面へ回転）
    const targetRotY = (player.isCrouching && activeDownGesture !== null)
      ? 0
      : (player.facing > 0 ? Math.PI * 0.5 : -Math.PI * 0.5);
    if (world3D.playerGroup) {
      world3D.playerGroup.rotation.y = expLerpAngle(world3D.playerGroup.rotation.y, targetRotY, 16, safeDt);
    }

    if (world3D.playerAnim && player.punchTimer <= 0) {
      if (!player.grounded) {
        // ジャンプ中は WalkJump モーションを維持
      } else if (player.isCrouching && activeDownGesture !== null) {
        world3D.playerAnim.play(activeDownGesture, { loop: THREE.LoopRepeat, fade: 0.12 });
      } else if (Math.abs(player.vx) > 2.4) {
        world3D.playerAnim.play('Running', { timeScale: isPower ? 1.35 : 1.1 });
      } else if (Math.abs(player.vx) > 0.35) {
        world3D.playerAnim.play('Walking', { timeScale: 1.2 });
      } else {
        world3D.playerAnim.play('Idle');
      }
    }
  }

  // --------------------------------------------------------------------------
  // 6) 3D プレイヤー位置・無敵点滅・ハイパー電池オーラ同期（残り 2.0 秒専用点滅）
  // --------------------------------------------------------------------------
  const targetZ = player.onLadder ? 1.24 : 0;
  player.z = expLerp(safeFinite(player.z, 0), targetZ, 22, safeDt);

  const targetAirOffsetY = (!player.grounded && !player.onLadder && !player.onElevator) ? -0.12 : 0;
  airVisualOffsetY = expLerp(airVisualOffsetY, targetAirOffsetY, 22, safeDt);

  if (world3D.playerGroup) {
    world3D.playerGroup.position.set(player.x, player.y + airVisualOffsetY, player.z);
    if (player.invulnTimer > 0) {
      // 時間ベース点滅（120Hz 倍速防止）
      world3D.playerGroup.visible = Math.floor(player.invulnTimer * 18) % 2 === 0;
    } else {
      world3D.playerGroup.visible = true;
    }
  }

  if (world3D.playerAura) {
    if (isPower) {
      const isPowerWarn = gameState.powerTimer <= POWER_UP_WARN_SEC;
      world3D.playerAura.visible = isPowerWarn
        ? (Math.floor(gameState.powerTimer * 14) % 2 === 0)
        : true;
      world3D.playerAura.rotation.y += safeDt * 4.5;
      world3D.playerAura.rotation.x += safeDt * 2.5;
    } else {
      world3D.playerAura.visible = false;
    }
  }

  // --------------------------------------------------------------------------
  // 7) 100m 光る杭引き抜きチェック
  // --------------------------------------------------------------------------
  const punchBox = getPunchHitbox();
  checkPlayerRivetPull(punchBox);
  if (gameState.phase !== 'playing') return;

  // --------------------------------------------------------------------------
  // 8) オイル炉（炎）接触チェック（25m 1F左端 / 50m 3F中央）
  // --------------------------------------------------------------------------
  for (let i = 0; i < stageDef.furnaces.length; i++) {
    const fn = stageDef.furnaces[i];
    if (Math.abs(player.x - fn.x) < 0.56 && Math.abs((player.y + 0.45) - (fn.y + 0.65)) < 0.68) {
      if (isPower) {
        // ハイパー中：ノーダメージ＋控えめな押し戻し（25m 1F左端炉は必ず右 +1）
        const pushDir = fn.x < -3.5 ? 1 : (player.x < fn.x ? -1 : 1);
        player.vx = pushDir * 2.4;
        player.x = clampStageX(fn.x + pushDir * 0.62, 0.35);
        sound.playClang();
        spawnParticles(fn.x + pushDir * 0.3, fn.y + 0.65, 0.15, 0xfacc15, 6, 3.6);
        return;
      }
      hurtPlayer(player.x < fn.x ? -1 : 1, { label: 'HOT!' });
      return;
    }
  }

  // --------------------------------------------------------------------------
  // 9) 巨大ボス本体との接触チェック（全4ステージ対応）
  // --------------------------------------------------------------------------
  const bDef = stageDef.boss;
  if (bDef && bossCtrl.phase !== 'falling' && bossCtrl.phase !== 'defeated') {
    if (typeof bDef.hurtMinX === 'number') {
      // 25m / 75m：左端固定ボスの占有領域チェック
      if (
        player.currentFloorIdx === bDef.floorIdx &&
        player.x < bDef.hurtMinX &&
        Math.abs(player.y - bossCtrl.y) < 1.35
      ) {
        if (isPower) {
          player.vx = 2.4;
          player.x = bDef.hurtMinX + 0.12;
          sound.playClang();
          spawnParticles(bDef.hurtMinX, bossCtrl.y + 0.8, 0.15, 0xfacc15, 6, 3.6);
          return;
        }
        hurtPlayer(1);
        player.x = bDef.hurtMinX + 0.12;
        return;
      }
    } else {
      // 50m / 100m：巡回ボス本体との距離接触チェック
      if (Math.abs(player.x - bossCtrl.x) < 0.85 && Math.abs((player.y + 0.45) - (bossCtrl.y + 0.75)) < 1.15) {
        const pushDir = player.x < bossCtrl.x ? -1 : 1;
        if (isPower) {
          player.vx = pushDir * 2.4;
          player.x = clampStageX(bossCtrl.x + pushDir * 0.90, 0.35);
          sound.playClang();
          spawnParticles(bossCtrl.x + pushDir * 0.45, bossCtrl.y + 0.8, 0.15, 0xfacc15, 6, 3.6);
          return;
        }
        hurtPlayer(pushDir);
        player.x = clampStageX(player.x + pushDir * 0.45, 0.35);
        return;
      }
    }
  }

  // --------------------------------------------------------------------------
  // 10) ゴール判定（25m / 50m / 75m 最上階ヒロイン到達）
  // --------------------------------------------------------------------------
  if (stageDef.clearCondition === 'reach_heroine' && stageDef.heroine) {
    const hr = stageDef.heroine;
    if (
      player.currentFloorIdx === hr.floorIdx &&
      Math.abs(player.x - hr.x) < (hr.goalRadius || 1.05) &&
      Math.abs(player.y - hr.y) < 1.0
    ) {
      triggerStageClear();
    }
  }
}

/* ============================================================================
 * 8. 余韻（Afterglow）専用アニメーション更新（GameOver / Clear / 100m Collapse）
 * ========================================================================== */

/**
 * ゲームオーバー余韻中のプレイヤー退避＆崩れ落ち演出更新
 * @param {number} dt 秒
 */
export function updatePlayerGameOverAnim(dt) {
  const safeDt = clamp(safeFinite(dt, 0), 0, 0.05);
  const stageDef = stageRuntime.stageDef;
  if (!stageDef || !world3D.playerGroup) return;

  world3D.playerGroup.visible = true;
  const fl = stageDef.floors[player.currentFloorIdx] || stageDef.floors[0];
  let minX = fl.xMin + 0.45;
  const maxX = fl.xMax - 0.45;
  if (stageDef.boss && stageDef.boss.floorIdx === fl.id && typeof stageDef.boss.hurtMinX === 'number') {
    minX = Math.max(minX, stageDef.boss.hurtMinX + 0.35);
  }

  player.x = expLerp(player.x, player.deathTargetX, 11, safeDt);
  if (minX < maxX) {
    player.x = clamp(player.x, minX, maxX);
  }

  const floorY = getFloorY(fl, player.x);
  player.vy -= 24.0 * safeDt;
  player.y += player.vy * safeDt;
  let onGround = false;
  if (player.y <= floorY) {
    player.y = floorY;
    player.vy = 0;
    onGround = true;
  }

  const nextZ = expLerp(world3D.playerGroup.position.z, player.deathZ, 9, safeDt);
  world3D.playerGroup.position.set(player.x, player.y, nextZ);

  // 近くに障害物が残っていれば奥＆外側へ退かしてダウン演出の被りを防止
  for (let i = 0; i < entities.barrels.length; i++) {
    const b = entities.barrels[i];
    if (!b.alive || !b.mesh) continue;
    const dx = b.x - player.x;
    if (Math.abs(dx) < 1.25 && Math.abs(b.y - player.y) < 1.5) {
      const push = dx >= 0 ? 1 : -1;
      b.x += push * safeDt * 2.2;
      b.mesh.position.x = b.x;
      b.mesh.position.z = expLerp(b.mesh.position.z, -0.35, 6, safeDt);
    }
  }
  for (let i = 0; i < entities.enemies.length; i++) {
    const en = entities.enemies[i];
    if (!en.alive || !en.mesh) continue;
    const dx = en.x - player.x;
    if (Math.abs(dx) < 1.25 && Math.abs(en.y - player.y) < 1.5) {
      const push = dx >= 0 ? 1 : -1;
      en.x += push * safeDt * 2.0;
      en.mesh.position.x = en.x;
      en.mesh.position.z = expLerp(en.mesh.position.z, -0.35, 6, safeDt);
    }
  }

  // 少し離れたタイミングで Death モーション開始
  player.deathDelay = Math.max(0, player.deathDelay - safeDt);
  if (
    !player.deathAnimStarted &&
    (player.deathDelay <= 0 || (onGround && Math.abs(player.x - player.deathTargetX) < 0.25))
  ) {
    player.deathAnimStarted = true;
    if (world3D.playerAnim) {
      world3D.playerAnim.play('Death', { loop: THREE.LoopOnce, timeScale: 0.9, fade: 0.08, force: true });
    }
  }

  const targetRotY = player.facing > 0 ? 0.35 : -0.35;
  world3D.playerGroup.rotation.y = expLerpAngle(world3D.playerGroup.rotation.y, targetRotY, 7, safeDt);

  // フォールバックモデル使用時も離れてからコテンと倒れる
  if (!world3D.playerAnim && player.deathAnimStarted) {
    world3D.playerGroup.rotation.z = expLerp(
      world3D.playerGroup.rotation.z,
      -player.facing * (Math.PI * 0.46),
      7,
      safeDt
    );
  }
}

/**
 * ステージクリア余韻中のヒロイン横並びダンス演出更新
 * @param {number} dt 秒
 */
export function updatePlayerStageClearAnim(dt) {
  const safeDt = clamp(safeFinite(dt, 0), 0, 0.05);
  updateGoalGestureSequence(safeDt);
  updateHeroineGoalQuip(safeDt);

  const stageDef = stageRuntime.stageDef;
  const hr = stageDef ? stageDef.heroine : null;
  if (!hr || !world3D.playerGroup || !world3D.friendGroup) return;

  const targetPX = safeFinite(hr.clearPlayerX, hr.x - 0.85);
  const targetFX = safeFinite(hr.clearFriendX, hr.x + 0.25);

  player.x = expLerp(player.x, targetPX, 7, safeDt);
  player.y = expLerp(player.y, hr.y, 10, safeDt);

  world3D.playerGroup.position.set(
    player.x,
    player.y,
    expLerp(world3D.playerGroup.position.z, 0.08, 7, safeDt)
  );
  world3D.playerGroup.rotation.y = expLerpAngle(world3D.playerGroup.rotation.y, 0.15, 8, safeDt);

  world3D.friendGroup.position.x = expLerp(world3D.friendGroup.position.x, targetFX, 7, safeDt);
  world3D.friendGroup.position.z = expLerp(world3D.friendGroup.position.z, 0.08, 7, safeDt);
  world3D.friendGroup.rotation.y = expLerpAngle(world3D.friendGroup.rotation.y, -0.15, 8, safeDt);
}

/**
 * 100m 全杭抜き崩落余韻中の 6F 自動合流（3次ベジェ中央吹き抜け＋手前 Z アーク）＆ゴール演出更新
 * @param {number} dt 秒
 */
export function updatePlayerRivetCollapseAnim(dt) {
  const safeDt = clamp(safeFinite(dt, 0), 0, 0.05);
  if (!world3D.playerGroup) return;

  const stageDef = stageRuntime.stageDef;
  const hr = stageDef ? stageDef.heroine : null;
  rivetReunionState.elapsed += safeDt;

  // Phase A/B: ボス墜落＋激突余韻（0.00〜1.65秒）は安全な外側足場で待機
  if (rivetReunionState.phase === 'wait') {
    world3D.playerGroup.position.set(player.x, player.y, 0.06);
    world3D.playerGroup.rotation.y = expLerpAngle(world3D.playerGroup.rotation.y, 0, 8, safeDt);

    if (rivetReunionState.elapsed >= RIVET_REUNION_START_SEC) {
      rivetReunionState.phase = 'jump';
      rivetReunionState.startX = player.x;
      rivetReunionState.startY = player.y;
      rivetReunionState.trailTimer = 0;
      sound.playJump();
      if (world3D.playerAnim) {
        const jumpClip = hasAnimClip(world3D.playerAnim, 'WalkJump') ? 'WalkJump' : 'Jump';
        world3D.playerAnim.play(jumpClip, {
          loop: THREE.LoopOnce,
          timeScale: 1.0,
          fade: 0.06,
          force: true
        });
      }
    }
    return;
  }

  // Phase C: 6F ヒロインのもとへ 3 次ベジェ軌道（中央吹き抜け通過＋手前 Z アーク）で自動跳躍（1.65〜2.35秒）
  if (rivetReunionState.phase === 'jump') {
    const u = clamp((rivetReunionState.elapsed - RIVET_REUNION_START_SEC) / RIVET_REUNION_JUMP_DUR, 0, 1);
    const tx = hr ? safeFinite(hr.clearPlayerX, -0.60) : -0.60;
    const ty = hr ? safeFinite(hr.y, 14.70) : 14.70;
    const sx = rivetReunionState.startX;
    const sy = rivetReunionState.startY;
    const side = sx >= 0 ? 1 : -1;
    const p1x = side * 0.4;
    const p1y = Math.min(ty, sy + 1.8);
    const p2y = ty + 0.55;
    const om = 1 - u;

    player.x = om * om * om * sx + 3 * om * om * u * p1x + 3 * om * u * u * tx + u * u * u * tx;
    player.y = om * om * om * sy + 3 * om * om * u * p1y + 3 * om * u * u * p2y + u * u * u * ty;
    player.z = 0.08 * u + Math.sin(u * Math.PI) * 1.35;

    world3D.playerGroup.position.set(player.x, player.y, player.z);
    world3D.playerGroup.rotation.y = expLerpAngle(world3D.playerGroup.rotation.y, 0.15, 10, safeDt);

    rivetReunionState.trailTimer -= safeDt;
    if (rivetReunionState.trailTimer <= 0 && u < 0.96) {
      rivetReunionState.trailTimer = 0.07;
      spawnParticles(player.x, player.y + 0.35, player.z, 0xfacc15, 2, 2.4);
    }

    if (u >= 1) {
      rivetReunionState.phase = 'celebrate';
      player.x = tx;
      player.y = ty;
      player.z = 0.08;
      if (hr) {
        player.currentFloorIdx = hr.floorIdx;
      }
      world3D.playerGroup.position.set(player.x, player.y, player.z);

      const fxX = hr ? hr.x : player.x;
      const fxY = (hr ? hr.y : player.y) + 0.9;
      spawnParticles(fxX, fxY, 0.1, 0xf472b6, 18, 5.6);
      spawnParticles(fxX, fxY, 0.1, 0xfacc15, 16, 5.6);

      startGoalGestureSequence();
      scheduleHeroineGoalQuip(0.25);
    }
    return;
  }

  // Phase D: 6F 着地後のヒロイン横並びクリア演出（2.35〜4.15秒）
  updateGoalGestureSequence(safeDt);
  updateHeroineGoalQuip(safeDt);

  if (!hr || !world3D.friendGroup) return;
  const targetPX = safeFinite(hr.clearPlayerX, -0.60);
  const targetFX = safeFinite(hr.clearFriendX, 0.55);

  player.x = expLerp(player.x, targetPX, 7, safeDt);
  player.y = expLerp(player.y, hr.y, 10, safeDt);

  world3D.playerGroup.position.set(
    player.x,
    player.y,
    expLerp(world3D.playerGroup.position.z, 0.08, 7, safeDt)
  );
  world3D.playerGroup.rotation.y = expLerpAngle(world3D.playerGroup.rotation.y, 0.15, 8, safeDt);

  world3D.friendGroup.position.x = expLerp(world3D.friendGroup.position.x, targetFX, 7, safeDt);
  world3D.friendGroup.position.z = expLerp(world3D.friendGroup.position.z, 0.08, 7, safeDt);
  world3D.friendGroup.rotation.y = expLerpAngle(world3D.friendGroup.rotation.y, -0.15, 8, safeDt);
}