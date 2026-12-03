/**
 * presentation.js
 * @version v1.1 (Quip & Goal-Quip Dedicated Tones, 0.10s Goal Quip Delay & Clear SVG Heart - Pattern B Phase 6)
 * @changes
 *   - プレイ中のヒロイン＆巨大ボスの英語セリフ出力トーンを専用滞在スタイル用の 'quippink' / 'quiprose' へ切替
 *   - ゴール時のヒロイン英語メッセージを遅延 0.10 秒＋専用トーン 'goalpink' へ変更（100m 6F 自動合流着地時の呼び出しも 0.10 秒へ統一しクリア余韻内のブツ切りを防止）
 *   - ステージクリアおよび 100m 6F 合流着地時にプレイヤー＆ヒロイン頭上中央へ自前 SVG ハート（非空テキスト 'HEART'＋トーン 'clearheart'）を予約表示する spawnClearHeart() を追加
 *   - bossCtrl インポートを保持し、既存の永続シャッフルバッグ・自己修復ライフサイクルガード・余韻演出の挙動を維持
 *
 * Tier 3A 演出モジュール：ジェスチャー・英語セリフ・余韻＆合流アニメーション統合管理（循環参照ゼロ）
 */

import {
  clamp,
  safeFinite
} from './constants.js?v=1';

import {
  getFloorY
} from './stages.js?v=1';

import {
  gameState,
  player,
  bossCtrl,
  stageRuntime,
  entities,
  enqueueFloatText
} from './world_state.js?v=1';

import { sound } from './audio.js?v=1';
import { THREE } from './materials.js?v=1';
import {
  world3D,
  spawnParticles
} from './world.js?v=1';

import {
  expLerp,
  expLerpAngle
} from './physics.js?v=1';

/* ============================================================================
 * 1. 定数定義（ジェスチャー候補・ゴールパターン・英語セリフ・100m 合流尺）
 * ========================================================================== */

/** 下ボタン用ジェスチャー候補（実在クリップのみ動的採用・Sitting 廃止） */
const DOWN_GESTURE_CANDIDATES = Object.freeze(['Wave', 'Yes', 'No', 'Dance', 'ThumbsUp']);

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

/** ゴール時のヒロイン短い英語メッセージ候補（6種・境界連続禁止シャッフルバッグ） */
const HEROINE_GOAL_QUIPS = Object.freeze([
  'THANK YOU!',
  'MY HERO!',
  'YOU DID IT!',
  'AMAZING!',
  'AWESOME!',
  'YAY!'
]);

/** プレイ中のヒロイン＆巨大ボス短い英単語セリフ候補（各5種・境界連続禁止シャッフルバッグ） */
const HEROINE_AMBIENT_QUIPS = Object.freeze([
  'HELP!',
  'SAVE ME!',
  'HURRY!',
  'HERE!',
  'WATCH OUT!'
]);

const BOSS_AMBIENT_QUIPS = Object.freeze([
  'ROAR!',
  'HAHA!',
  'GRRR!',
  'BOOM!',
  'TRY ME!'
]);

/** プレイ中セリフの同時発話防止クールダウン（秒） */
const AMBIENT_QUIP_COOLDOWN_SEC = 3.8;

/** 100m 崩落後の 6F 自動合流演出タイムライン定数（秒） */
const RIVET_REUNION_START_SEC = 1.65;
const RIVET_REUNION_JUMP_DUR = 0.70;

/* ============================================================================
 * 2. モジュール内部ステート（永続シャッフルバッグ5種 ＋ 一時演出ステート）
 * ========================================================================== */

/** セッション永続シャッフルバッグ群（ステージ切替・リトライでもリセットせず偏り防止） */
const downGestureBagState = { bag: [], lastKey: null, sig: '' };
const goalGestureBagState = { bag: [], lastKey: null, sig: '' };
const heroineGoalQuipBagState = { bag: [], lastKey: null, sig: '' };
const heroineAmbientQuipBagState = { bag: [], lastKey: null, sig: '' };
const bossAmbientQuipBagState = { bag: [], lastKey: null, sig: '' };

/** 現在再生中の下ボタンジェスチャー名（null で非ジェスチャー中） */
let activeDownGesture = null;

/** ゴール演出シーケンサー実行ステート */
const goalGestureSeq = {
  pattern: null,
  stepIdx: 0,
  elapsed: 0
};

/** ゴール時のヒロイン英語メッセージ予約ステート */
const heroineGoalQuipState = {
  pending: false,
  delayTimer: 0
};

/** プレイ中ボス＆ヒロイン英語セリフの共有タイマー＆クールダウン時計 */
const ambientQuipState = {
  heroineTimer: 6.0,
  bossTimer: 10.5,
  silenceCooldown: 0,
  lastQuipSimTime: -99
};

/** 100m 崩落後の 6F 自動合流実行ステート */
const rivetReunionState = {
  elapsed: 0,
  phase: 'wait',
  startX: 0,
  startY: 0,
  trailTimer: 0
};

/** 自己修復ライフサイクルガード（main.js 無変更でリスタート／ステージ切替／デバッグワープを自動検知） */
const lifecycleGuard = {
  initialized: false,
  stageDef: null,
  loop: -1,
  simTimeSec: -1,
  elapsedStageSec: -1
};

/* ============================================================================
 * 3. 自己修復ステートガード ＆ 共通ユーティリティ（クリップ確認・統一シャッフルバッグ）
 * ========================================================================== */

/**
 * 一時演出ステートのみを安全初期化する（永続シャッフルバッグ5種は一切クリアしない）
 */
function resetTransientStates() {
  activeDownGesture = null;
  player.isCrouching = false;

  goalGestureSeq.pattern = null;
  goalGestureSeq.stepIdx = 0;
  goalGestureSeq.elapsed = 0;

  heroineGoalQuipState.pending = false;
  heroineGoalQuipState.delayTimer = 0;

  rivetReunionState.elapsed = 0;
  rivetReunionState.phase = 'wait';
  rivetReunionState.startX = 0;
  rivetReunionState.startY = 0;
  rivetReunionState.trailTimer = 0;

  ambientQuipState.heroineTimer = 5.5 + Math.random() * 3.0;
  ambientQuipState.bossTimer = 9.5 + Math.random() * 3.5;
  ambientQuipState.silenceCooldown = 1.8;
  ambientQuipState.lastQuipSimTime = -99;
}

/**
 * ステージ切替・周回変化・仮想時計またはステージ経過時間の巻き戻りを自動検知し、
 * 残留した一時演出ステートを自己修復リセットする
 */
function ensureLifecycleSync() {
  const curStageDef = stageRuntime.stageDef || null;
  const curLoop = Math.floor(safeFinite(gameState.loop, 1));
  const curSimTime = safeFinite(gameState.simTimeSec, 0);
  const curElapsed = safeFinite(gameState.elapsedStageSec, 0);

  if (!lifecycleGuard.initialized) {
    lifecycleGuard.initialized = true;
    lifecycleGuard.stageDef = curStageDef;
    lifecycleGuard.loop = curLoop;
    lifecycleGuard.simTimeSec = curSimTime;
    lifecycleGuard.elapsedStageSec = curElapsed;
    ambientQuipState.heroineTimer = 5.5 + Math.random() * 3.0;
    ambientQuipState.bossTimer = 9.5 + Math.random() * 3.5;
    ambientQuipState.silenceCooldown = 1.8;
    ambientQuipState.lastQuipSimTime = -99;
    return;
  }

  const stageChanged = curStageDef !== lifecycleGuard.stageDef;
  const loopChanged = curLoop !== lifecycleGuard.loop;
  const simRewound = curSimTime < lifecycleGuard.simTimeSec - 0.001;
  const elapsedRewound = curElapsed < lifecycleGuard.elapsedStageSec - 0.001;

  if (stageChanged || loopChanged || simRewound || elapsedRewound) {
    resetTransientStates();
  }

  lifecycleGuard.stageDef = curStageDef;
  lifecycleGuard.loop = curLoop;
  lifecycleGuard.simTimeSec = curSimTime;
  lifecycleGuard.elapsedStageSec = curElapsed;
}

/**
 * AnimController 内に指定クリップが実在するか安全判定
 * @param {object|null} animCtrl
 * @param {string} clipName
 * @returns {boolean}
 */
export function hasAnimClip(animCtrl, clipName) {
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
 * @param {readonly T[] | T[]} validItems
 * @param {(item: T) => string} [getKey]
 * @returns {T|null}
 */
export function drawFromShuffleBag(bagState, validItems, getKey) {
  if (!bagState || !Array.isArray(validItems) || validItems.length === 0) return null;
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

/* ============================================================================
 * 4. 下ボタンランダムジェスチャー管理（player.isCrouching 単一窓口）
 * ========================================================================== */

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
 * 現在再生中の下ボタンジェスチャー名を返す（非ジェスチャー時は null）
 * @returns {string|null}
 */
export function getActiveDownGesture() {
  ensureLifecycleSync();
  return activeDownGesture;
}

/**
 * 下ボタンジェスチャーを解除し、player.isCrouching も一元的に false へ同期する
 * @param {boolean} [snapFacing=false] true の場合、ジェスチャー解除時に進行方向へ即向きスナップ（パンチ用）
 * @returns {boolean} 解除直前にジェスチャー中だった場合 true
 */
export function clearDownGesture(snapFacing = false) {
  ensureLifecycleSync();
  const wasActive = activeDownGesture !== null || player.isCrouching;
  activeDownGesture = null;
  player.isCrouching = false;

  if (snapFacing && wasActive && world3D.playerGroup) {
    world3D.playerGroup.rotation.y = player.facing > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
  }
  return wasActive;
}

/**
 * 下ボタン入力条件に応じてジェスチャー状態と player.isCrouching を単一窓口で同期する
 * @param {boolean} wantGesture ジェスチャー継続・開始条件を満たしているか
 * @returns {string|null} 現在のアクティブジェスチャー名
 */
export function syncDownGesture(wantGesture) {
  ensureLifecycleSync();
  if (wantGesture) {
    if (activeDownGesture === null) {
      activeDownGesture = drawNextDownGesture();
    }
    player.isCrouching = activeDownGesture !== null;
  } else {
    player.isCrouching = false;
    activeDownGesture = null;
  }
  return activeDownGesture;
}

/* ============================================================================
 * 5. ゴール時ジェスチャーシーケンサー ＆ ヒロイン英語ゴールメッセージ ＆ クリアハート
 * ========================================================================== */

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
export function resetGoalGestureSequence() {
  goalGestureSeq.pattern = null;
  goalGestureSeq.stepIdx = 0;
  goalGestureSeq.elapsed = 0;
}

/**
 * ゴール時のヒロイン短い英語メッセージ予約をリセット
 */
export function resetHeroineGoalQuip() {
  heroineGoalQuipState.pending = false;
  heroineGoalQuipState.delayTimer = 0;
}

/**
 * ゴール時のヒロイン短い英語メッセージを遅延予約
 * @param {number} [delaySec=0.10]
 */
export function scheduleHeroineGoalQuip(delaySec = 0.10) {
  ensureLifecycleSync();
  heroineGoalQuipState.pending = true;
  heroineGoalQuipState.delayTimer = Math.max(0, safeFinite(delaySec, 0.10));
}

/**
 * ステージクリアおよび 100m 6F 合流着地時にプレイヤー＆ヒロイン頭上中央へ自前 SVG ハートを表示予約する
 * @param {object|null} [stageDef]
 */
export function spawnClearHeart(stageDef = stageRuntime.stageDef) {
  ensureLifecycleSync();
  const def = stageDef || stageRuntime.stageDef;
  const hr = def ? def.heroine : null;
  if (!hr) return;

  const targetPX = safeFinite(hr.clearPlayerX, hr.x - 0.85);
  const targetFX = safeFinite(hr.clearFriendX, hr.x + 0.25);
  const midX = (targetPX + targetFX) * 0.5;
  const heartY = safeFinite(hr.y, 14.85) + 0.35;

  enqueueFloatText(midX, heartY, 'HEART', 'clearheart');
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
  enqueueFloatText(qx, qy, phrase, 'goalpink');
}

/**
 * 実在クリップのみを含むゴール演出パターン一覧から偏りなく1種を抽選して再生開始
 */
export function startGoalGestureSequence() {
  ensureLifecycleSync();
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

/* ============================================================================
 * 6. プレイ中の巨大ボス ＆ ヒロイン短い英単語セリフ（共有クールダウン時計）
 * ========================================================================== */

/**
 * 巨大ボスの短い英単語セリフを画面端回避の内側オフセットで表示（共有クールダウン遵守）
 * @param {object} stageDef
 * @returns {boolean} 発話した場合 true
 */
function emitBossQuipInternal(stageDef) {
  if (!stageDef || !stageDef.boss) return false;
  if (bossCtrl.phase === 'falling' || bossCtrl.phase === 'defeated') return false;

  const simTime = safeFinite(gameState.simTimeSec, 0);
  if (
    ambientQuipState.silenceCooldown > 0 ||
    (simTime - ambientQuipState.lastQuipSimTime) < AMBIENT_QUIP_COOLDOWN_SEC
  ) {
    return false;
  }

  const phrase = drawFromShuffleBag(bossAmbientQuipBagState, BOSS_AMBIENT_QUIPS);
  if (!phrase) return false;

  ambientQuipState.silenceCooldown = AMBIENT_QUIP_COOLDOWN_SEC;
  ambientQuipState.lastQuipSimTime = simTime;

  const bx = safeFinite(bossCtrl.x, 0);
  const by = safeFinite(bossCtrl.y, 11.9);
  const bqX = bx < -1.5 ? bx + 1.30 : (bx > 1.5 ? bx - 1.30 : bx);
  const bqY = by + 1.05;
  enqueueFloatText(bqX, bqY, phrase, 'quiprose');
  return true;
}

/**
 * ボス固有アクション（タル投下・ジャッキ発射等）連動の任意セリフ発火窓口（共有クールダウン遵守）
 * @param {object} stageDef
 * @returns {boolean} 発話した場合 true
 */
export function notifyBossActionQuip(stageDef) {
  if (!stageDef || gameState.phase !== 'playing') return false;
  ensureLifecycleSync();
  const emitted = emitBossQuipInternal(stageDef);
  if (emitted) {
    ambientQuipState.bossTimer = 10.0 + Math.random() * 4.5;
  }
  return emitted;
}

/**
 * プレイ中の巨大ボス＆ヒロインによる短い英単語セリフを控えめな間隔で更新
 * - 同時発話防止クールダウン（3.8秒）と画面端・HUD回避の内側自動オフセットを適用
 * @param {number} dt 秒
 * @param {object} stageDef
 */
export function updateAmbientQuips(dt, stageDef) {
  if (!stageDef || gameState.phase !== 'playing') return;
  ensureLifecycleSync();

  const safeDt = clamp(safeFinite(dt, 0), 0, 0.05);
  if (safeDt <= 0) return;

  if (ambientQuipState.silenceCooldown > 0) {
    ambientQuipState.silenceCooldown = Math.max(0, ambientQuipState.silenceCooldown - safeDt);
  }
  ambientQuipState.heroineTimer -= safeDt;
  ambientQuipState.bossTimer -= safeDt;

  const simTime = safeFinite(gameState.simTimeSec, 0);
  if (
    ambientQuipState.silenceCooldown > 0 ||
    (simTime - ambientQuipState.lastQuipSimTime) < AMBIENT_QUIP_COOLDOWN_SEC
  ) {
    return;
  }

  // ヒロインの短い英単語セリフ（projectWorldToScreen の +0.78 補正を考慮し HUD 被りを防止）
  if (ambientQuipState.heroineTimer <= 0 && stageDef.heroine) {
    ambientQuipState.heroineTimer = 8.5 + Math.random() * 4.0;
    ambientQuipState.silenceCooldown = AMBIENT_QUIP_COOLDOWN_SEC;
    ambientQuipState.lastQuipSimTime = simTime;

    const hr = stageDef.heroine;
    const hrx = safeFinite(hr.x, 0);
    const hry = safeFinite(hr.y, 14.85);
    const hqX = hrx > 1.2 ? hrx - 1.35 : hrx + 1.25;
    const hqY = hry - 0.15;
    const phrase = drawFromShuffleBag(heroineAmbientQuipBagState, HEROINE_AMBIENT_QUIPS);
    if (phrase) {
      enqueueFloatText(hqX, hqY, phrase, 'quippink');
    }
    return;
  }

  // 巨大ボスの短い英単語セリフ（画面端回避のため内側オフセット適用）
  if (
    ambientQuipState.bossTimer <= 0 &&
    stageDef.boss &&
    bossCtrl.phase !== 'falling' &&
    bossCtrl.phase !== 'defeated'
  ) {
    ambientQuipState.bossTimer = 10.0 + Math.random() * 4.5;
    emitBossQuipInternal(stageDef);
  }
}

/* ============================================================================
 * 7. 100m 崩落後 6F 自動合流初期化 ＆ 余韻（Afterglow）専用アニメーション更新
 * ========================================================================== */

/**
 * 100m 杭全抜き完了直後に 6F 自動合流演出ステートと待機モーションを初期化する
 */
export function initRivetReunionState() {
  ensureLifecycleSync();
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
}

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
  ensureLifecycleSync();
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
  ensureLifecycleSync();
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

      spawnClearHeart(stageDef);
      startGoalGestureSequence();
      scheduleHeroineGoalQuip(0.10);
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