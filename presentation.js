/**
 * presentation.js
 * @version v1.8 (100m 6F Reunion Subtle Loop-Specific Celebration, Chime & Sparkle - Phase 5)
 * @changes
 *   - rivetReunionState へ celebrateMsgSent / sparkleDone を追加し、resetTransientStates()・initRivetReunionState()・着地遷移時の全経路で確実に初期化
 *   - updatePlayerRivetCollapseAnim() の 100m 6F 合流着地（2.35s）時に sound.playLoopCelebrate() を再生し、通常祝福台詞（goalpink）の代わりに 2.45s で (midX, hr.y + 0.86) から loopcelebrate（周回数文字列）を発火
 *   - 3.10s に淡金 4 粒＋白 4 粒（計 8 粒）の控えめな祝福スパークルを 1 回放出する演出を追加
 *
 * Tier 3A 演出モジュール：ジェスチャー・英語セリフ・オープニング・余韻＆合流アニメーション統合管理（循環参照ゼロ）
 */

import {
  INTRO_CUTSCENE_SEC,
  Z_LAYERS,
  clamp,
  lerp,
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
 * 1. 定数定義（ジェスチャー候補・ゴールパターン・見慣れた英語セリフ・演出尺）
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

/** ゴール時のヒロイン見慣れた短い祝福メッセージ候補（6種・境界連続禁止シャッフルバッグ） */
const HEROINE_GOAL_QUIPS = Object.freeze([
  'THANK YOU!',
  'MY HERO!',
  'GOOD JOB!',
  'GREAT!',
  'NICE!',
  'YAY!'
]);

/** プレイ中のヒロイン見慣れた短い助け求めセリフ候補（5種・境界連続禁止シャッフルバッグ） */
const HEROINE_AMBIENT_QUIPS = Object.freeze([
  'HELP!',
  'HELP ME!',
  'SAVE ME!',
  'HURRY!',
  'HERE!'
]);

/** プレイ中の巨大ボス見慣れた英語擬音語・笑いセリフ候補（5種・境界連続禁止シャッフルバッグ） */
const BOSS_AMBIENT_QUIPS = Object.freeze([
  'ROAR!',
  'HAHA!',
  'GRRR!',
  'BOOM!',
  'BAM!'
]);

/** プレイ中セリフの同時発話防止クールダウン（秒） */
const AMBIENT_QUIP_COOLDOWN_SEC = 3.8;

/** 25m / 50m / 75m クリア時ボス急襲・ハート割れ・2本脱出ハシゴ拉致・見送り余韻タイムライン定数（秒） */
const CLEAR_SWOOP_START_SEC = 1.65;
const CLEAR_SWOOP_DUR_SEC = 0.60;
const CLEAR_ABDUCT_START_SEC = CLEAR_SWOOP_START_SEC + CLEAR_SWOOP_DUR_SEC; // 2.25s
const CLEAR_LIFT_ARC_DUR_SEC = 0.35;
const CLEAR_LIFT_ARC_HEIGHT = 0.18;
const CLEAR_WIGGLE_START_SEC = 2.42;
const CLEAR_WIGGLE_RAMP_SEC = 0.18;
const CLEAR_TURN_START_SEC = 2.50;
const CLEAR_ABDUCT_HELP_SEC = 2.75;
const CLEAR_CLIMB_START_SEC = 2.85;
const CLEAR_CLIMB_DUR_SEC = 1.20;
const CLEAR_CLIMB_END_SEC = CLEAR_CLIMB_START_SEC + CLEAR_CLIMB_DUR_SEC; // 4.05s
const CLEAR_CLIMB_SOUND_INTERVAL_SEC = 0.30;
const CLEAR_CLIMB_BOUNCE_AMP = 0.045;
const CLEAR_LADDER_BOSS_Z = -0.18;
const CLEAR_PLAYER_STEP_X = 0.22;

/** 拉致時のヒロイン左脇・Sitting 抱えられ姿勢オフセット＆3軸イヤイヤ抵抗揺れ定数（重心逆補正・3D非重複） */
const CLEAR_CARRY_OFFSET_X = -0.49;
const CLEAR_CARRY_OFFSET_Y = 1.22;
const CLEAR_CARRY_OFFSET_Z = 0.70;
const CLEAR_CARRY_FALLBACK_OFFSET_X = -0.42;
const CLEAR_CARRY_FALLBACK_OFFSET_Y = 1.16;
const CLEAR_CARRY_FALLBACK_OFFSET_Z = 0.56;
const CLEAR_CARRY_ROT_Y = 0.16;
const CLEAR_CARRY_ROT_Z = 1.05;
const CLEAR_CARRY_WIGGLE_X_AMP = 0.07;
const CLEAR_CARRY_WIGGLE_Y_AMP = 0.22;
const CLEAR_CARRY_WIGGLE_Z_AMP = 0.09;
const CLEAR_CARRY_WIGGLE_X_FREQ = 11.4; // 約 1.81Hz
const CLEAR_CARRY_WIGGLE_Y_FREQ = 13.8; // 約 2.20Hz
const CLEAR_CARRY_WIGGLE_Z_FREQ = 15.1; // 約 2.40Hz

/** 100m 崩落後の 6F 自動合流・ループ別お祝い演出タイムライン定数（秒） */
const RIVET_REUNION_START_SEC = 1.65;
const RIVET_REUNION_JUMP_DUR = 0.70;
const RIVET_CELEBRATE_MSG_SEC = 2.45;
const RIVET_CELEBRATE_SPARKLE_SEC = 3.10;

/** 初回オープニング演出タイムライン定数（計 3.75 秒） */
const INTRO_STANCE_DUR_SEC = 0.55;
const INTRO_LEAP_DUR_SEC = 0.65;
const INTRO_LAND_SEC = INTRO_STANCE_DUR_SEC + INTRO_LEAP_DUR_SEC; // 1.20s
const INTRO_THUMP2_SEC = 1.75;
const INTRO_HELP_SEC = 2.20;
const INTRO_PLAYER_HOP_SEC = 2.85;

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

/** 25m / 50m / 75m クリア時ボス急襲・ハート割れ・2本脱出ハシゴ拉致ステート */
const stageClearState = {
  active: false,
  elapsed: 0,
  phase: 'celebrate',
  bossStartX: 0,
  bossStartY: 0,
  bossStartZ: Z_LAYERS.BOSS,
  bossTargetX: 0,
  bossTargetY: 0,
  climbAnimStarted: false,
  climbSoundTimer: 0,
  climbSoundCount: 0,
  abductHelpSent: false,
  abductHidden: false
};

/** 初回 ST 1-1 限定 3.75s オープニング演出ステート */
const introState = {
  active: false,
  elapsed: 0,
  stageDef: null,
  bossStartX: -0.45,
  bossStartY: 15.65,
  leapStarted: false,
  thump1Done: false,
  thump2Done: false,
  helpDone: false,
  playerHopDone: false
};

/** 100m 崩落後の 6F 自動合流実行ステート */
const rivetReunionState = {
  elapsed: 0,
  phase: 'wait',
  startX: 0,
  startY: 0,
  startZ: Z_LAYERS.PLAYER,
  trailTimer: 0,
  celebrateMsgSent: false,
  sparkleDone: false
};

/** 自己修復ライフサイクルガード（gameState.sessionId 一本化により即リトライ／ワープも 100% 検知） */
const lifecycleGuard = {
  initialized: false,
  sessionId: -1,
  stageDef: null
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

  stageClearState.active = false;
  stageClearState.elapsed = 0;
  stageClearState.phase = 'celebrate';
  stageClearState.bossStartZ = Z_LAYERS.BOSS;
  stageClearState.climbAnimStarted = false;
  stageClearState.climbSoundTimer = 0;
  stageClearState.climbSoundCount = 0;
  stageClearState.abductHelpSent = false;
  stageClearState.abductHidden = false;

  introState.active = false;
  introState.elapsed = 0;
  introState.stageDef = null;
  introState.leapStarted = false;
  introState.thump1Done = false;
  introState.thump2Done = false;
  introState.helpDone = false;
  introState.playerHopDone = false;

  rivetReunionState.elapsed = 0;
  rivetReunionState.phase = 'wait';
  rivetReunionState.startX = 0;
  rivetReunionState.startY = 0;
  rivetReunionState.startZ = Z_LAYERS.PLAYER;
  rivetReunionState.trailTimer = 0;
  rivetReunionState.celebrateMsgSent = false;
  rivetReunionState.sparkleDone = false;

  ambientQuipState.heroineTimer = 5.5 + Math.random() * 3.0;
  ambientQuipState.bossTimer = 9.5 + Math.random() * 3.5;
  ambientQuipState.silenceCooldown = 1.8;
  ambientQuipState.lastQuipSimTime = -99;
}

/**
 * gameState.sessionId の更新（ステージ切替・即リトライ・デバッグワープ）を自動検知し、
 * 残留した一時演出ステートを自己修復リセットする
 */
function ensureLifecycleSync() {
  const curSessionId = Math.floor(safeFinite(gameState.sessionId, 0));
  const curStageDef = stageRuntime.stageDef || null;

  if (!lifecycleGuard.initialized) {
    lifecycleGuard.initialized = true;
    lifecycleGuard.sessionId = curSessionId;
    lifecycleGuard.stageDef = curStageDef;
    ambientQuipState.heroineTimer = 5.5 + Math.random() * 3.0;
    ambientQuipState.bossTimer = 9.5 + Math.random() * 3.5;
    ambientQuipState.silenceCooldown = 1.8;
    ambientQuipState.lastQuipSimTime = -99;
    return;
  }

  if (curSessionId !== lifecycleGuard.sessionId || curStageDef !== lifecycleGuard.stageDef) {
    resetTransientStates();
    lifecycleGuard.sessionId = curSessionId;
    lifecycleGuard.stageDef = curStageDef;
  }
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
 * ステージクリアおよび 100m 6F 合流着地時にプレイヤー＆ヒロイン頭上中央（hr.y + 0.32）へ自前 SVG ハートを表示予約する
 * @param {object|null} [stageDef]
 * @param {boolean} [holdForBreak=false] true でボス急襲まで静止待機（clearhearthold）
 */
export function spawnClearHeart(stageDef = stageRuntime.stageDef, holdForBreak = false) {
  ensureLifecycleSync();
  const def = stageDef || stageRuntime.stageDef;
  const hr = def ? def.heroine : null;
  if (!hr) return;

  const targetPX = safeFinite(hr.clearPlayerX, hr.x - 0.85);
  const targetFX = safeFinite(hr.clearFriendX, hr.x + 0.25);
  const midX = (targetPX + targetFX) * 0.5;
  const heartY = safeFinite(hr.y, 14.85) + 0.32;

  enqueueFloatText(midX, heartY, 'HEART', holdForBreak ? 'clearhearthold' : 'clearheart');
}

/**
 * 予約中のヒロイン英語メッセージを時間更新し、到達時に 2 人の頭上中央（midX, hr.y + 0.74）へ表示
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

  const targetPX = safeFinite(hr.clearPlayerX, hr.x - 0.85);
  const targetFX = safeFinite(hr.clearFriendX, hr.x + 0.25);
  const midX = (targetPX + targetFX) * 0.5;
  const qy = safeFinite(hr.y, 14.85) + 0.74;
  enqueueFloatText(midX, qy, phrase, 'goalpink');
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
 * 6. プレイ中の巨大ボス ＆ ヒロイン短い英単語セリフ（外側アンカー・完全非重複）
 * ========================================================================== */

/**
 * 巨大ボスの見慣れた擬音語セリフを外側アンカー（follow:'boss'・wy = by + 0.92）で表示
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
  const placeRight = bx < -0.5 ? true : (bx > 0.5 ? false : (bossCtrl.dir <= 0));
  const bqX = placeRight ? bx + 0.95 : bx - 0.95;
  const bqY = by + 0.92;
  enqueueFloatText(bqX, bqY, phrase, placeRight ? 'quiprosel' : 'quiproser');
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
 * - 同時発話防止クールダウン（3.8秒）とキャラ非重複の外側アンカー配置を適用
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

  // ヒロインの短い助け求めセリフ（キャラ外側の空きスペースへ外側アンカー配置）
  if (ambientQuipState.heroineTimer <= 0 && stageDef.heroine) {
    ambientQuipState.heroineTimer = 8.5 + Math.random() * 4.0;
    ambientQuipState.silenceCooldown = AMBIENT_QUIP_COOLDOWN_SEC;
    ambientQuipState.lastQuipSimTime = simTime;

    const hr = stageDef.heroine;
    const hrx = safeFinite(hr.x, 0);
    const hry = safeFinite(hr.y, 14.85);
    const placeLeft = hrx > 1.2;
    const hqX = placeLeft ? hrx - 0.58 : hrx + 0.58;
    const hqY = hry + 0.08;
    const phrase = drawFromShuffleBag(heroineAmbientQuipBagState, HEROINE_AMBIENT_QUIPS);
    if (phrase) {
      enqueueFloatText(hqX, hqY, phrase, placeLeft ? 'quippinkr' : 'quippinkl');
    }
    return;
  }

  // 巨大ボスの見慣れた英語擬音語セリフ（外側アンカー＋follow:'boss' 追従）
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
 * 7. 初回 ST 1-1 限定 3.75 秒アーケード・オープニング演出
 * ========================================================================== */

/**
 * 初回起動オープニング演出の現在経過秒数を返す（タップスキップ 0.45s 判定用）
 * @returns {number}
 */
export function getIntroElapsedSec() {
  return introState.active ? introState.elapsed : 0;
}

/**
 * 初回 ST 1-1 オープニング演出を初期化（ボスが最上階バルコニーで仁王立ち → 6F 定位置へ飛び降り威嚇）
 * @param {object|null} [stageDef]
 */
export function initIntroCutscene(stageDef = stageRuntime.stageDef) {
  ensureLifecycleSync();
  resetTransientStates();

  const def = stageDef || stageRuntime.stageDef;
  if (!def || !def.boss || !def.heroine) return;

  introState.active = true;
  introState.elapsed = 0;
  introState.stageDef = def;
  introState.leapStarted = false;
  introState.thump1Done = false;
  introState.thump2Done = false;
  introState.helpDone = false;
  introState.playerHopDone = false;

  const hr = def.heroine;
  introState.bossStartX = safeFinite(hr.x, 0.7) - 1.15;
  introState.bossStartY = safeFinite(hr.y, 15.65);

  bossCtrl.x = introState.bossStartX;
  bossCtrl.y = introState.bossStartY;
  bossCtrl.z = 0.15;
  bossCtrl.rotY = -0.22;

  player.z = Z_LAYERS.PLAYER;

  if (world3D.bossGroup) {
    world3D.bossGroup.visible = true;
    world3D.bossGroup.position.set(bossCtrl.x, bossCtrl.y, bossCtrl.z);
    world3D.bossGroup.rotation.set(0, bossCtrl.rotY, 0);
  }
  if (world3D.friendGroup) {
    world3D.friendGroup.visible = true;
    world3D.friendGroup.position.set(hr.x, hr.y, Z_LAYERS.HEROINE);
    world3D.friendGroup.rotation.set(0, -0.35, 0);
  }
  if (world3D.playerGroup) {
    world3D.playerGroup.visible = true;
    world3D.playerGroup.position.set(player.x, player.y, Z_LAYERS.PLAYER);
    world3D.playerGroup.rotation.set(0, player.facing > 0 ? Math.PI * 0.5 : -Math.PI * 0.5, 0);
  }

  if (world3D.bossAnim) {
    world3D.bossAnim.play('Idle', { force: true });
  }
  if (world3D.friendAnim) {
    const waveClip = hasAnimClip(world3D.friendAnim, 'Wave') ? 'Wave' : 'Idle';
    world3D.friendAnim.play(waveClip, { loop: THREE.LoopRepeat, timeScale: 1.35, fade: 0.06, force: true });
  }
  if (world3D.playerAnim) {
    world3D.playerAnim.play('Idle', { force: true });
  }
}

/**
 * 初回オープニング演出を終了し、全3キャラの定位置スナップ・アニメーション復元・台詞クールダウン初期化を行う
 * @param {boolean} [wasSkipped=false]
 */
export function finishIntroCutscene(wasSkipped = false) {
  const def = introState.stageDef || stageRuntime.stageDef;

  introState.active = false;
  introState.elapsed = 0;
  introState.leapStarted = false;
  introState.thump1Done = false;
  introState.thump2Done = false;
  introState.helpDone = false;
  introState.playerHopDone = false;

  if (wasSkipped) {
    gameState.shakeTimer = 0;
  }

  if (def && def.boss) {
    const bDef = def.boss;
    bossCtrl.x = bDef.x;
    bossCtrl.y = bDef.y;
    bossCtrl.z = Z_LAYERS.BOSS;
    bossCtrl.rotY = (bDef.mode === 'barrel_thrower' || bDef.mode === 'jack_thrower')
      ? Math.PI * 0.42
      : 0;
    if (world3D.bossGroup) {
      world3D.bossGroup.visible = true;
      world3D.bossGroup.position.set(bossCtrl.x, bossCtrl.y, bossCtrl.z);
      world3D.bossGroup.rotation.set(0, bossCtrl.rotY, 0);
    }
    if (world3D.bossAnim) {
      const bossInitAnim = bDef.mode === 'patrol_boss' || bDef.mode === 'rivet_boss' ? 'Walking' : 'Idle';
      world3D.bossAnim.play(bossInitAnim, { force: true });
    }
  }

  if (def && def.heroine) {
    const hr = def.heroine;
    if (world3D.friendGroup) {
      world3D.friendGroup.visible = true;
      world3D.friendGroup.position.set(hr.x, hr.y, Z_LAYERS.HEROINE);
      world3D.friendGroup.rotation.set(0, -0.30, 0);
    }
    if (world3D.friendAnim) {
      const waveClip = hasAnimClip(world3D.friendAnim, 'Wave') ? 'Wave' : 'Idle';
      world3D.friendAnim.play(waveClip, { loop: THREE.LoopRepeat, timeScale: 1.0, force: true });
    }
  }

  player.z = Z_LAYERS.PLAYER;
  if (world3D.playerGroup) {
    world3D.playerGroup.visible = true;
    world3D.playerGroup.position.set(player.x, player.y, Z_LAYERS.PLAYER);
    world3D.playerGroup.rotation.set(0, player.facing > 0 ? Math.PI * 0.5 : -Math.PI * 0.5, 0);
  }
  if (world3D.playerAnim) {
    world3D.playerAnim.play('Idle', { force: true });
  }

  // OP 直後にプレイ中台詞が即被りしないようクールダウンを安全初期化
  ambientQuipState.heroineTimer = 5.5 + Math.random() * 3.0;
  ambientQuipState.bossTimer = 9.5 + Math.random() * 3.5;
  ambientQuipState.silenceCooldown = 2.8;
  ambientQuipState.lastQuipSimTime = safeFinite(gameState.simTimeSec, 0);
}

/**
 * 初回オープニング演出をフレーム更新する（INTRO_CUTSCENE_SEC = 3.75s 到達で true を返す）
 * @param {number} dt 秒
 * @returns {boolean} 演出完走時 true
 */
export function updateIntroCutscene(dt) {
  const safeDt = clamp(safeFinite(dt, 0), 0, 0.05);
  const def = introState.stageDef || stageRuntime.stageDef;
  if (!introState.active || !def || !def.boss || !def.heroine) {
    return true;
  }

  introState.elapsed += safeDt;
  const t = introState.elapsed;
  const bDef = def.boss;
  const hr = def.heroine;

  // Phase 1 (0.00〜0.55s): 登場のタメ（ボスが 7F ヒロイン横で仁王立ち、ヒロインは慌てて手を振る）
  if (t < INTRO_STANCE_DUR_SEC) {
    bossCtrl.x = introState.bossStartX;
    bossCtrl.y = introState.bossStartY;
    bossCtrl.z = 0.15;
    bossCtrl.rotY = expLerpAngle(bossCtrl.rotY, -0.22, 8, safeDt);
    if (world3D.bossGroup) {
      world3D.bossGroup.position.set(bossCtrl.x, bossCtrl.y, bossCtrl.z);
      world3D.bossGroup.rotation.set(0, bossCtrl.rotY, 0);
    }
  }
  // Phase 2 (0.55〜1.20s): ボスが 7F から 6F 定位置へ大きな弧を描いて豪快に跳び降りる（0.65s・Z 連続補間）
  else if (t < INTRO_LAND_SEC) {
    if (!introState.leapStarted) {
      introState.leapStarted = true;
      sound.playJump();
      if (world3D.bossAnim) {
        const jumpClip = hasAnimClip(world3D.bossAnim, 'Jump') ? 'Jump' : 'Idle';
        world3D.bossAnim.play(jumpClip, { loop: THREE.LoopOnce, timeScale: 0.90, fade: 0.05, force: true });
      }
    }

    const u = clamp((t - INTRO_STANCE_DUR_SEC) / INTRO_LEAP_DUR_SEC, 0, 1);
    bossCtrl.x = introState.bossStartX + (bDef.x - introState.bossStartX) * u;
    bossCtrl.y = introState.bossStartY + (bDef.y - introState.bossStartY) * u + Math.sin(u * Math.PI) * 1.45;
    bossCtrl.z = lerp(0.15, Z_LAYERS.BOSS, u) + Math.sin(u * Math.PI) * 0.55;
    bossCtrl.rotY = expLerpAngle(bossCtrl.rotY, -Math.PI * 0.35, 10, safeDt);
    if (world3D.bossGroup) {
      world3D.bossGroup.position.set(bossCtrl.x, bossCtrl.y, bossCtrl.z);
      world3D.bossGroup.rotation.set(0, bossCtrl.rotY, 0);
    }
  }
  // Phase 3 (1.20s〜): 6F 着地重撃（playBossStomp＋ROAR!）→ 2回目威嚇（1.75s）
  else {
    bossCtrl.x = bDef.x;
    bossCtrl.y = bDef.y;
    bossCtrl.z = Z_LAYERS.BOSS;
    bossCtrl.rotY = expLerpAngle(bossCtrl.rotY, Math.PI * 0.42, 12, safeDt);
    if (world3D.bossGroup) {
      world3D.bossGroup.position.set(bossCtrl.x, bossCtrl.y, bossCtrl.z);
      world3D.bossGroup.rotation.set(0, bossCtrl.rotY, 0);
    }

    if (!introState.thump1Done) {
      introState.thump1Done = true;
      gameState.shakeTimer = 0.24;
      if (typeof sound.playBossStomp === 'function') {
        sound.playBossStomp();
      } else {
        sound.playSmash();
      }
      spawnParticles(bDef.x, bDef.y + 0.2, 0.15, 0xfbbf24, 14, 5.2);
      if (world3D.bossAnim) {
        const punchClip = hasAnimClip(world3D.bossAnim, 'Punch') ? 'Punch' : 'Yes';
        world3D.bossAnim.play(punchClip, { loop: THREE.LoopOnce, timeScale: 1.35, fade: 0.05, force: true });
      }
      enqueueFloatText(bDef.x + 0.95, bDef.y + 0.92, 'ROAR!', 'quiprosel');
    }

    if (!introState.thump2Done && t >= INTRO_THUMP2_SEC) {
      introState.thump2Done = true;
      gameState.shakeTimer = 0.16;
      sound.playPunch();
      spawnParticles(bDef.x + 0.25, bDef.y + 0.5, 0.18, 0xf97316, 10, 4.4);
      if (world3D.bossAnim) {
        const tauntClip = hasAnimClip(world3D.bossAnim, 'Yes') ? 'Yes' : 'Punch';
        world3D.bossAnim.play(tauntClip, { loop: THREE.LoopOnce, timeScale: 1.25, fade: 0.06, force: true });
      }
    }
  }

  // Phase 4 (2.20s〜): ヒロインが大きく手を振り HELP! 発声（ROAR! と 1.00s の間合い確保）
  if (!introState.helpDone && t >= INTRO_HELP_SEC) {
    introState.helpDone = true;
    const placeLeft = hr.x > 1.2;
    const hqX = placeLeft ? hr.x - 0.58 : hr.x + 0.58;
    const hqY = hr.y + 0.08;
    enqueueFloatText(hqX, hqY, 'HELP!', placeLeft ? 'quippinkr' : 'quippinkl');
    spawnParticles(hr.x, hr.y + 0.65, 0.12, 0xf472b6, 10, 4.2);
    if (world3D.friendAnim) {
      const waveClip = hasAnimClip(world3D.friendAnim, 'Wave') ? 'Wave' : 'Idle';
      world3D.friendAnim.play(waveClip, { loop: THREE.LoopRepeat, timeScale: 1.45, fade: 0.06, force: true });
    }
  }

  // Phase 5 (2.85〜3.75s): 1F 自機が ThumbsUp で決意表明し、0.90s の開始余韻を経てプレイ開始
  if (!introState.playerHopDone && t >= INTRO_PLAYER_HOP_SEC) {
    introState.playerHopDone = true;
    if (world3D.playerAnim) {
      const readyClip = hasAnimClip(world3D.playerAnim, 'ThumbsUp')
        ? 'ThumbsUp'
        : (hasAnimClip(world3D.playerAnim, 'Yes') ? 'Yes' : 'Idle');
      world3D.playerAnim.play(readyClip, { loop: THREE.LoopOnce, timeScale: 1.25, fade: 0.06, force: true });
    }
  }

  if (t >= INTRO_CUTSCENE_SEC) {
    finishIntroCutscene(false);
    return true;
  }
  return false;
}

/* ============================================================================
 * 8. 25m / 50m / 75m クリア演出（ボス急襲・ハート割れ・巨体用2本脱出ハシゴ拉致・見送り余韻）
 *    ＆ 100m 崩落後 6F 自動合流・ゲームオーバー余韻アニメーション更新
 * ========================================================================== */

/**
 * ステージ定義の巨体用 2 本脱出ハシゴ中心 X（未定義時は clearFriendX + 0.92）を取得
 * @param {object|null} stageDef
 * @param {number} targetFX
 * @returns {number}
 */
function resolveBossClearTargetX(stageDef, targetFX) {
  if (stageDef && Array.isArray(stageDef.escapeLadders) && stageDef.escapeLadders.length > 0) {
    return safeFinite(stageDef.escapeLadders[0].centerX, targetFX + 0.92);
  }
  return targetFX + 0.92;
}

/**
 * 25m / 50m / 75m クリア演出（喜び余韻 → ボス急襲 → ハート割れ＆掴みタメ → 2本ハシゴ登り → 見送り余韻）を初期化
 * @param {object|null} [stageDef]
 */
export function initStageClearSequence(stageDef = stageRuntime.stageDef) {
  ensureLifecycleSync();

  const def = stageDef || stageRuntime.stageDef;
  const hr = def ? def.heroine : null;

  stageClearState.active = true;
  stageClearState.elapsed = 0;
  stageClearState.phase = 'celebrate';
  stageClearState.climbAnimStarted = false;
  stageClearState.climbSoundTimer = 0;
  stageClearState.climbSoundCount = 0;
  stageClearState.abductHelpSent = false;
  stageClearState.abductHidden = false;

  const targetFX = hr ? safeFinite(hr.clearFriendX, hr.x + 0.25) : 0.85;
  stageClearState.bossTargetX = resolveBossClearTargetX(def, targetFX);
  stageClearState.bossTargetY = hr ? safeFinite(hr.y, 14.85) : 14.85;
  stageClearState.bossStartX = clamp(
    safeFinite(bossCtrl.x, stageClearState.bossTargetX - 3.5),
    stageClearState.bossTargetX - 4.2,
    stageClearState.bossTargetX + 3.2
  );
  stageClearState.bossStartY = safeFinite(bossCtrl.y, stageClearState.bossTargetY - 2.6);
  stageClearState.bossStartZ = safeFinite(bossCtrl.z, Z_LAYERS.BOSS);

  if (world3D.bossGroup) {
    world3D.bossGroup.visible = true;
    world3D.bossGroup.rotation.z = 0;
  }
  if (world3D.friendGroup) {
    world3D.friendGroup.rotation.x = 0;
    world3D.friendGroup.rotation.z = 0;
  }
  if (world3D.bossAnim) {
    const idleClip = hasAnimClip(world3D.bossAnim, 'Idle') ? 'Idle' : 'Walking';
    world3D.bossAnim.play(idleClip, { loop: THREE.LoopRepeat, fade: 0.08, force: true });
  }

  spawnClearHeart(def, true);
  startGoalGestureSequence();
  scheduleHeroineGoalQuip(0.10);
}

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
  rivetReunionState.startZ = safeFinite(player.z, Z_LAYERS.PLAYER);
  rivetReunionState.trailTimer = 0;
  rivetReunionState.celebrateMsgSent = false;
  rivetReunionState.sparkleDone = false;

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
 * 25m / 50m / 75m ステージクリア演出更新（計 4.45 秒）
 * （0.00〜1.65s 喜びダンス → 1.65〜2.25s ボス急襲 → 2.25〜2.85s ハート割れ＆Sitting左脇抱え・体勢転換＆2.75s HELP! → 2.85〜4.05s 2本ハシゴ4拍ステップ登り → 4.05〜4.45s 見送り余韻）
 * @param {number} dt 秒
 */
export function updatePlayerStageClearAnim(dt) {
  const safeDt = clamp(safeFinite(dt, 0), 0, 0.05);
  ensureLifecycleSync();

  const stageDef = stageRuntime.stageDef;
  const hr = stageDef ? stageDef.heroine : null;
  if (!hr || !world3D.playerGroup || !world3D.friendGroup) return;

  const targetPX = safeFinite(hr.clearPlayerX, hr.x - 0.85);
  const targetFX = safeFinite(hr.clearFriendX, hr.x + 0.25);
  const midX = (targetPX + targetFX) * 0.5;

  // 旧呼び出し互換ガード：initStageClearSequence 未経由でも安全にステート同期
  if (!stageClearState.active) {
    stageClearState.active = true;
    stageClearState.elapsed = 0;
    stageClearState.phase = 'celebrate';
    stageClearState.climbAnimStarted = false;
    stageClearState.climbSoundTimer = 0;
    stageClearState.climbSoundCount = 0;
    stageClearState.abductHelpSent = false;
    stageClearState.abductHidden = false;
    stageClearState.bossTargetX = resolveBossClearTargetX(stageDef, targetFX);
    stageClearState.bossTargetY = safeFinite(hr.y, 14.85);
    stageClearState.bossStartX = clamp(
      safeFinite(bossCtrl.x, stageClearState.bossTargetX - 3.5),
      stageClearState.bossTargetX - 4.2,
      stageClearState.bossTargetX + 3.2
    );
    stageClearState.bossStartY = safeFinite(bossCtrl.y, stageClearState.bossTargetY - 2.6);
    stageClearState.bossStartZ = safeFinite(bossCtrl.z, Z_LAYERS.BOSS);
  }

  stageClearState.elapsed += safeDt;
  const elapsed = stageClearState.elapsed;

  // プレイヤーはバルコニー上で所定位置へ整列し、2.85s 以降は +0.22u 一歩踏み出して見上げる
  const isPlayerStepping = stageClearState.phase === 'abduct' && elapsed >= CLEAR_CLIMB_START_SEC;
  const desiredPX = isPlayerStepping ? targetPX + CLEAR_PLAYER_STEP_X : targetPX;
  player.x = expLerp(player.x, desiredPX, isPlayerStepping ? 5.5 : 7, safeDt);
  player.y = expLerp(player.y, hr.y, 10, safeDt);
  world3D.playerGroup.position.set(
    player.x,
    player.y,
    expLerp(world3D.playerGroup.position.z, 0.08, 7, safeDt)
  );

  // --------------------------------------------------------------------------
  // Phase 1: 喜びダンスの余韻（0.00〜1.65秒）
  // --------------------------------------------------------------------------
  if (stageClearState.phase === 'celebrate') {
    updateGoalGestureSequence(safeDt);
    updateHeroineGoalQuip(safeDt);

    world3D.playerGroup.rotation.y = expLerpAngle(world3D.playerGroup.rotation.y, 0.15, 8, safeDt);
    world3D.friendGroup.position.x = expLerp(world3D.friendGroup.position.x, targetFX, 7, safeDt);
    world3D.friendGroup.position.y = expLerp(world3D.friendGroup.position.y, hr.y, 10, safeDt);
    world3D.friendGroup.position.z = expLerp(world3D.friendGroup.position.z, 0.08, 7, safeDt);
    world3D.friendGroup.rotation.x = 0;
    world3D.friendGroup.rotation.y = expLerpAngle(world3D.friendGroup.rotation.y, -0.15, 8, safeDt);
    world3D.friendGroup.rotation.z = 0;

    if (elapsed >= CLEAR_SWOOP_START_SEC) {
      stageClearState.phase = 'swoop';
      stageClearState.bossTargetX = resolveBossClearTargetX(stageDef, targetFX);
      stageClearState.bossTargetY = hr.y;
      stageClearState.bossStartX = clamp(
        safeFinite(bossCtrl.x, stageClearState.bossTargetX - 3.5),
        stageClearState.bossTargetX - 4.2,
        stageClearState.bossTargetX + 3.2
      );
      stageClearState.bossStartY = safeFinite(bossCtrl.y, hr.y - 2.6);
      stageClearState.bossStartZ = safeFinite(bossCtrl.z, Z_LAYERS.BOSS);

      sound.playJump();
      if (world3D.bossGroup) {
        world3D.bossGroup.visible = true;
        world3D.bossGroup.rotation.z = 0;
      }
      if (world3D.bossAnim) {
        const jumpClip = hasAnimClip(world3D.bossAnim, 'Jump') ? 'Jump' : 'Walking';
        world3D.bossAnim.play(jumpClip, { loop: THREE.LoopOnce, timeScale: 0.95, fade: 0.05, force: true });
      }
    }
    return;
  }

  // --------------------------------------------------------------------------
  // Phase 2: ボス急襲跳躍（1.65〜2.25秒：2本脱出ハシゴ前 centerX へ連続 Z 補間で着地）
  // --------------------------------------------------------------------------
  if (stageClearState.phase === 'swoop') {
    updateGoalGestureSequence(safeDt);
    updateHeroineGoalQuip(safeDt);

    const u = clamp((elapsed - CLEAR_SWOOP_START_SEC) / CLEAR_SWOOP_DUR_SEC, 0, 1);
    const bx = stageClearState.bossStartX + (stageClearState.bossTargetX - stageClearState.bossStartX) * u;
    const by = stageClearState.bossStartY + (stageClearState.bossTargetY - stageClearState.bossStartY) * u + Math.sin(u * Math.PI) * 1.90;
    const bz = lerp(stageClearState.bossStartZ, 0.08, u) + Math.sin(u * Math.PI) * 0.62;

    bossCtrl.x = bx;
    bossCtrl.y = by;
    bossCtrl.z = bz;

    if (world3D.bossGroup) {
      world3D.bossGroup.position.set(bx, by, bz);
      const swoopRot = bx < targetFX ? Math.PI * 0.35 : -Math.PI * 0.35;
      world3D.bossGroup.rotation.y = expLerpAngle(world3D.bossGroup.rotation.y, swoopRot, 12, safeDt);
    }

    world3D.playerGroup.rotation.y = expLerpAngle(world3D.playerGroup.rotation.y, 0.28, 8, safeDt);
    world3D.friendGroup.position.x = expLerp(world3D.friendGroup.position.x, targetFX, 7, safeDt);
    world3D.friendGroup.position.y = expLerp(world3D.friendGroup.position.y, hr.y, 10, safeDt);
    world3D.friendGroup.position.z = expLerp(world3D.friendGroup.position.z, 0.08, 7, safeDt);
    world3D.friendGroup.rotation.x = 0;
    world3D.friendGroup.rotation.z = 0;

    if (u >= 1) {
      stageClearState.phase = 'abduct';
      stageClearState.climbAnimStarted = false;
      stageClearState.climbSoundTimer = 0;
      stageClearState.climbSoundCount = 0;
      stageClearState.abductHelpSent = false;
      stageClearState.abductHidden = false;

      bossCtrl.x = stageClearState.bossTargetX;
      bossCtrl.y = stageClearState.bossTargetY;
      bossCtrl.z = 0.08;
      if (world3D.bossGroup) {
        world3D.bossGroup.position.set(bossCtrl.x, bossCtrl.y, bossCtrl.z);
      }

      // 着地重撃＆ハートその場割れ＆ひび割れ音＆自機ショック（No＋OH NO!）
      gameState.shakeTimer = 0.26;
      if (typeof sound.playBossStomp === 'function') {
        sound.playBossStomp();
      } else {
        sound.playSmash();
      }
      if (typeof sound.playHeartBreak === 'function') {
        sound.playHeartBreak();
      }
      spawnParticles(bossCtrl.x, bossCtrl.y + 0.22, 0.18, 0xfbbf24, 14, 5.4);
      spawnParticles(midX, hr.y + 0.85, 0.18, 0xfb7185, 12, 4.6);

      resetGoalGestureSequence();
      resetHeroineGoalQuip();

      enqueueFloatText(midX, hr.y + 0.32, 'BROKEN', 'brokenheart');
      enqueueFloatText(targetPX - 0.10, hr.y + 0.48, 'OH NO!', 'panicquip');

      if (world3D.playerAnim) {
        const shockClip = hasAnimClip(world3D.playerAnim, 'No') ? 'No' : 'Idle';
        world3D.playerAnim.play(shockClip, { loop: THREE.LoopRepeat, timeScale: 1.25, fade: 0.06, force: true });
      }
      if (world3D.friendAnim) {
        // 捕獲瞬間から両膝を折り腕をすくめた抱えられ専用姿勢（Sitting）へ自然に移行
        if (hasAnimClip(world3D.friendAnim, 'Sitting')) {
          world3D.friendAnim.play('Sitting', { loop: THREE.LoopOnce, timeScale: 1.35, fade: 0.08, force: true });
        } else {
          world3D.friendAnim.play('Idle', { loop: THREE.LoopRepeat, fade: 0.08, force: true });
        }
      }
      if (world3D.bossAnim) {
        const grabClip = hasAnimClip(world3D.bossAnim, 'Punch') ? 'Punch' : 'Yes';
        world3D.bossAnim.play(grabClip, { loop: THREE.LoopOnce, timeScale: 1.35, fade: 0.04, force: true });
      }
    }
    return;
  }

  // --------------------------------------------------------------------------
  // Phase 3: 掴み上げリフトアーク＆左脇 Sitting 抱え＆体勢転換（2.25〜2.85秒）
  // --------------------------------------------------------------------------
  world3D.playerGroup.rotation.y = expLerpAngle(
    world3D.playerGroup.rotation.y,
    isPlayerStepping ? 0.58 : 0.42,
    isPlayerStepping ? 8 : 10,
    safeDt
  );

  const useSitCarry = Boolean(world3D.friendAnim && hasAnimClip(world3D.friendAnim, 'Sitting'));
  const carryOffX = useSitCarry ? CLEAR_CARRY_OFFSET_X : CLEAR_CARRY_FALLBACK_OFFSET_X;
  const carryOffY = useSitCarry ? CLEAR_CARRY_OFFSET_Y : CLEAR_CARRY_FALLBACK_OFFSET_Y;
  const carryOffZ = useSitCarry ? CLEAR_CARRY_OFFSET_Z : CLEAR_CARRY_FALLBACK_OFFSET_Z;

  // 2.42s から 0.18s で滑らかに立ち上がる 3 軸イヤイヤ抵抗揺れ（1.8〜2.4Hz・全境界 C1 連続）
  const wiggleRamp = clamp((elapsed - CLEAR_WIGGLE_START_SEC) / CLEAR_WIGGLE_RAMP_SEC, 0, 1);
  const wiggleT = Math.max(0, elapsed - CLEAR_WIGGLE_START_SEC);
  const wiggleX = Math.sin(wiggleT * CLEAR_CARRY_WIGGLE_X_FREQ) * CLEAR_CARRY_WIGGLE_X_AMP * wiggleRamp;
  const wiggleY = Math.sin(wiggleT * CLEAR_CARRY_WIGGLE_Y_FREQ) * CLEAR_CARRY_WIGGLE_Y_AMP * wiggleRamp;
  const wiggleZ = Math.sin(wiggleT * CLEAR_CARRY_WIGGLE_Z_FREQ) * CLEAR_CARRY_WIGGLE_Z_AMP * wiggleRamp;

  if (elapsed < CLEAR_CLIMB_START_SEC) {
    const isTurningToLadder = elapsed >= CLEAR_TURN_START_SEC;
    const targetBossZ = isTurningToLadder ? CLEAR_LADDER_BOSS_Z : 0.08;
    const targetBossRotY = isTurningToLadder ? Math.PI : -0.45;

    bossCtrl.x = stageClearState.bossTargetX;
    bossCtrl.y = stageClearState.bossTargetY;
    bossCtrl.z = expLerp(bossCtrl.z, targetBossZ, 11, safeDt);

    if (world3D.bossGroup) {
      world3D.bossGroup.position.set(bossCtrl.x, bossCtrl.y, bossCtrl.z);
      world3D.bossGroup.rotation.y = expLerpAngle(world3D.bossGroup.rotation.y, targetBossRotY, 11, safeDt);
    }

    // 捕獲直後 0.35s（2.25〜2.60s）の放物線リフトアーク（+0.18u）でひょいっと持ち上げ
    const liftU = clamp((elapsed - CLEAR_ABDUCT_START_SEC) / CLEAR_LIFT_ARC_DUR_SEC, 0, 1);
    const liftArcY = liftU < 1 ? Math.sin(liftU * Math.PI) * CLEAR_LIFT_ARC_HEIGHT : 0;

    // Z 軸を先行補間（rate: 18）してボスの手前外側から持ち上げ、全フレームでめり込みゼロを保証
    world3D.friendGroup.position.set(
      expLerp(world3D.friendGroup.position.x, bossCtrl.x + carryOffX, 10, safeDt),
      expLerp(world3D.friendGroup.position.y, bossCtrl.y + carryOffY + liftArcY, 12, safeDt),
      expLerp(world3D.friendGroup.position.z, bossCtrl.z + carryOffZ, 18, safeDt)
    );
    world3D.friendGroup.rotation.x = expLerp(world3D.friendGroup.rotation.x, wiggleX, 14, safeDt);
    world3D.friendGroup.rotation.y = expLerpAngle(world3D.friendGroup.rotation.y, CLEAR_CARRY_ROT_Y + wiggleY, 12, safeDt);
    world3D.friendGroup.rotation.z = expLerp(world3D.friendGroup.rotation.z, CLEAR_CARRY_ROT_Z + wiggleZ, 12, safeDt);

    // 2.75s：ヒロイン左顔横から追従 HELP!（abducthelp）＋ 8bit 助け呼び音を発火
    if (!stageClearState.abductHelpSent && elapsed >= CLEAR_ABDUCT_HELP_SEC) {
      stageClearState.abductHelpSent = true;
      const fg = world3D.friendGroup.position;
      enqueueFloatText(fg.x - 0.36, fg.y - 0.44, 'HELP!', 'abducthelp');
      if (typeof sound.playHelpCall === 'function') {
        sound.playHelpCall();
      }
    }
    return;
  }

  // --------------------------------------------------------------------------
  // Phase 4: 巨体用 2 本脱出ハシゴ登り（2.85〜4.05秒：4拍ステップ波＋昇降重音＆焦り小粒子）
  // --------------------------------------------------------------------------
  if (elapsed < CLEAR_CLIMB_END_SEC) {
    if (!stageClearState.climbAnimStarted) {
      stageClearState.climbAnimStarted = true;
      stageClearState.climbSoundTimer = 0;
      stageClearState.climbSoundCount = 0;
      if (world3D.bossAnim) {
        const climbClip = hasAnimClip(world3D.bossAnim, 'Walking') ? 'Walking' : 'Jump';
        world3D.bossAnim.play(climbClip, { loop: THREE.LoopRepeat, timeScale: 1.75, fade: 0.06, force: true });
      }
    }

    const v = clamp((elapsed - CLEAR_CLIMB_START_SEC) / CLEAR_CLIMB_DUR_SEC, 0, 1);
    const climbProgress = v * 0.22 + v * v * 0.78 - 0.008 * Math.sin(v * Math.PI * 8.0);
    const climbY = stageClearState.bossTargetY + climbProgress * 6.4;
    const swayX = Math.sin(v * Math.PI * 4.0) * 0.08;
    const climbBounceY = Math.abs(Math.sin(v * Math.PI * 4.0)) * CLEAR_CLIMB_BOUNCE_AMP;

    bossCtrl.x = stageClearState.bossTargetX + swayX;
    bossCtrl.y = climbY;
    bossCtrl.z = expLerp(bossCtrl.z, CLEAR_LADDER_BOSS_Z, 14, safeDt);

    if (world3D.bossGroup) {
      world3D.bossGroup.position.set(bossCtrl.x, bossCtrl.y, bossCtrl.z);
      world3D.bossGroup.rotation.y = expLerpAngle(world3D.bossGroup.rotation.y, Math.PI, 14, safeDt);
    }

    // Phase 3 から全軸 expLerp 連続追従（段差 0.000u・3D めり込み 0.00u・4拍バウンド＋3軸イヤイヤ抵抗）
    world3D.friendGroup.position.set(
      expLerp(world3D.friendGroup.position.x, bossCtrl.x + carryOffX, 20, safeDt),
      expLerp(world3D.friendGroup.position.y, bossCtrl.y + carryOffY + climbBounceY, 20, safeDt),
      expLerp(world3D.friendGroup.position.z, bossCtrl.z + carryOffZ, 20, safeDt)
    );
    world3D.friendGroup.rotation.x = expLerp(world3D.friendGroup.rotation.x, wiggleX, 14, safeDt);
    world3D.friendGroup.rotation.y = expLerpAngle(world3D.friendGroup.rotation.y, CLEAR_CARRY_ROT_Y + wiggleY, 14, safeDt);
    world3D.friendGroup.rotation.z = expLerp(world3D.friendGroup.rotation.z, CLEAR_CARRY_ROT_Z + wiggleZ, 14, safeDt);

    // 万一フレーム飛びで Phase 3 の 2.75s を跨いだ場合の安全フォールバック発火
    if (!stageClearState.abductHelpSent) {
      stageClearState.abductHelpSent = true;
      const fg = world3D.friendGroup.position;
      enqueueFloatText(fg.x - 0.36, fg.y - 0.44, 'HELP!', 'abducthelp');
      if (typeof sound.playHelpCall === 'function') {
        sound.playHelpCall();
      }
    }

    // 巨体 2 本ハシゴ昇降重音（0.30 秒刻み・最大 4 拍）＋ ヒロイン頭上へ焦り小粒子 2 粒
    stageClearState.climbSoundTimer -= safeDt;
    if (stageClearState.climbSoundCount < 4 && stageClearState.climbSoundTimer <= 0) {
      stageClearState.climbSoundCount += 1;
      stageClearState.climbSoundTimer = CLEAR_CLIMB_SOUND_INTERVAL_SEC;
      if (typeof sound.playBossClimb === 'function') {
        sound.playBossClimb();
      } else {
        sound.playStep(true);
      }
      const fg = world3D.friendGroup.position;
      spawnParticles(fg.x - 0.32, fg.y + 0.48, fg.z + 0.08, 0xf472b6, 1, 2.6);
      spawnParticles(fg.x - 0.32, fg.y + 0.48, fg.z + 0.08, 0xffffff, 1, 2.8);
    }
    return;
  }

  // --------------------------------------------------------------------------
  // Phase 5: 見送り余韻（4.05〜4.45秒：上空へ消えた後のバルコニー自機を一拍映す）
  // --------------------------------------------------------------------------
  if (!stageClearState.abductHidden) {
    stageClearState.abductHidden = true;
    if (world3D.bossGroup) world3D.bossGroup.visible = false;
    if (world3D.friendGroup) world3D.friendGroup.visible = false;
  }
}

/**
 * 100m 全杭抜き崩落余韻中の 6F 自動合流（3次ベジェ中央吹き抜け＋手前 Z アーク）＆ループ別お祝い演出更新
 * @param {number} dt 秒
 */
export function updatePlayerRivetCollapseAnim(dt) {
  const safeDt = clamp(safeFinite(dt, 0), 0, 0.05);
  ensureLifecycleSync();
  if (!world3D.playerGroup) return;

  const stageDef = stageRuntime.stageDef;
  const hr = stageDef ? stageDef.heroine : null;
  rivetReunionState.elapsed += safeDt;

  // Phase A/B: ボス墜落＋激突余韻（0.00〜1.65秒）は安全な外側足場で Z_LAYERS.PLAYER を維持して待機
  if (rivetReunionState.phase === 'wait') {
    player.z = expLerp(safeFinite(player.z, Z_LAYERS.PLAYER), Z_LAYERS.PLAYER, 12, safeDt);
    world3D.playerGroup.position.set(player.x, player.y, player.z);
    world3D.playerGroup.rotation.y = expLerpAngle(world3D.playerGroup.rotation.y, 0, 8, safeDt);

    if (rivetReunionState.elapsed >= RIVET_REUNION_START_SEC) {
      rivetReunionState.phase = 'jump';
      rivetReunionState.startX = player.x;
      rivetReunionState.startY = player.y;
      rivetReunionState.startZ = safeFinite(player.z, Z_LAYERS.PLAYER);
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

  // Phase C: 6F ヒロインのもとへ 3 次ベジェ軌道（中央吹き抜け通過＋連続 Z アーク）で自動跳躍（1.65〜2.35秒）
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
    player.z = lerp(rivetReunionState.startZ, 0.08, u) + Math.sin(u * Math.PI) * 1.35;

    world3D.playerGroup.position.set(player.x, player.y, player.z);
    world3D.playerGroup.rotation.y = expLerpAngle(world3D.playerGroup.rotation.y, 0.15, 10, safeDt);

    rivetReunionState.trailTimer -= safeDt;
    if (rivetReunionState.trailTimer <= 0 && u < 0.96) {
      rivetReunionState.trailTimer = 0.07;
      spawnParticles(player.x, player.y + 0.35, player.z, 0xfacc15, 2, 2.4);
    }

    if (u >= 1) {
      rivetReunionState.phase = 'celebrate';
      rivetReunionState.celebrateMsgSent = false;
      rivetReunionState.sparkleDone = false;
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

      if (typeof sound.playLoopCelebrate === 'function') {
        sound.playLoopCelebrate();
      }

      spawnClearHeart(stageDef, false);
      startGoalGestureSequence();
    }
    return;
  }

  // Phase D: 6F 着地後のヒロイン横並びクリア演出（2.35〜5.05秒：2.45s ループ別お祝い＆3.10s 控えめスパークル）
  updateGoalGestureSequence(safeDt);

  if (!hr || !world3D.friendGroup) return;
  const targetPX = safeFinite(hr.clearPlayerX, -0.60);
  const targetFX = safeFinite(hr.clearFriendX, 0.55);
  const midX = (targetPX + targetFX) * 0.5;
  const baseY = safeFinite(hr.y, 14.70);

  if (!rivetReunionState.celebrateMsgSent && rivetReunionState.elapsed >= RIVET_CELEBRATE_MSG_SEC) {
    rivetReunionState.celebrateMsgSent = true;
    const loopNum = Math.max(1, Math.floor(safeFinite(gameState.loop, 1)));
    enqueueFloatText(midX, baseY + 0.86, String(loopNum), 'loopcelebrate');
  }

  if (!rivetReunionState.sparkleDone && rivetReunionState.elapsed >= RIVET_CELEBRATE_SPARKLE_SEC) {
    rivetReunionState.sparkleDone = true;
    spawnParticles(midX, baseY + 0.95, 0.14, 0xfef08a, 4, 3.8);
    spawnParticles(midX, baseY + 0.95, 0.14, 0xffffff, 4, 4.0);
  }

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
  world3D.friendGroup.rotation.x = 0;
  world3D.friendGroup.rotation.y = expLerpAngle(world3D.friendGroup.rotation.y, -0.15, 8, safeDt);
  world3D.friendGroup.rotation.z = 0;
}