/**
 * player_ctrl.js
 * @version v1.23 (Ladder Context Flags Publication for Context-Dependent Snap - Phase 1)
 * @changes
 *   - 文脈依存スナップ（案A-2）Phase 1: はしご文脈フラグ ladderCtxUp / ladderCtxDown の算出・公開を追加（updateLadderContextFlags）。吸着判定と同一条件から入力条件（|my| ゲート・角度比ゲート・my の符号）を除いた鏡像評価で、半径は吸着半径 LADDER_GRAB_RADIUS_X を流用し広げない。下方向は上端 ±0.45u 帯・静的 yTop・上端接続必須という下降吸着の非対称条件をそのまま評価する。昇降中は両フラグ常時 ON。フラグの追加のみで、吸着・移動の既存挙動は一切変えない（input.js v1.9 が Phase 2 で参照する）
 *   - 入力補正 A2 Phase 2（input.js v1.6 の支配軸スナップ前提）: はしご吸着の強度ゲートを 0.48 → 0.35 へ緩和し LADDER_GRAB_MIN_INPUT として定数化（浅い倒し dist≒12.6px から吸着可能に。反転再吸着の免除判定も同値へ統一）／空中吸着ゲート vy<=1.2 → 3.0 へ緩和しジャンプ頂点手前から取り付けるよう改善（P5）／吸着時の中心 x 寄せ expLerp rate 16 → 24 へ高速化し横滑りの持続を約 0.19 秒 → 約 0.125 秒へ短縮（P4）
 *   - コンベア逆らい登りの緩和分岐（角度比 0.54・半径 0.44 の別経路）を標準条件へ統合して削除。A2 スナップ下ではジョグ入力で mx=0 または my=0 のいずれかとなり緩和経路が標準経路を上回る場面が消滅し、キーボード斜め（±1）でも角度比は 1.0 で標準経路が成立するため、削除による挙動変化はない
 *   - はしご反転時の引っかかり修正（Phase 1）: 登り切り／降り切り直後の再吸着クールダウンについて、反転方向（来た方向へ戻る入力）の再吸着を免除（lastExitedLadderDir で離脱方向を記録。連続昇降防止はロック側で担保）／吸着半径 LADDER_GRAB_RADIUS_X を 0.54 → 0.64 へ拡大し、見た目の重なり開始距離（約0.63）との死帯を解消
 *   - checkPlayerRivetPull() にて、最終 8 本目杭（isFinalRivet）のスコア表示高さのみ r.y + 0.35 → r.y - 0.50 へ調整し、100m 崩落時の LOOP CLEAR 表示との重なりを全機種で完全分離（1〜7 本目は従来の r.y + 0.35 を維持）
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
  Z_LAYERS,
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
  openRivetHoleVisual,
  triggerCenterFloorCollapseVisual,
  clearHazardsOnStageClear,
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

import {
  getActiveDownGesture,
  clearDownGesture,
  syncDownGesture,
  resetGoalGestureSequence,
  resetHeroineGoalQuip,
  initStageClearSequence,
  initRivetReunionState
} from './presentation.js?v=1';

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

/** 歩行・はしご昇降時の足音発火周期タイマー（0.18 秒間隔） */
const STEP_SOUND_INTERVAL_SEC = 0.18;
let stepSoundTimer = 0;

/** パンチ先行入力バッファ（0.14 秒）・はしご吸着半径／ジェスチャー抑止半径・再吸着保護 */
const PLAYER_PUNCH_BUFFER_TIME = 0.14;
const LADDER_GRAB_RADIUS_X = 0.64;
/** はしご吸着に必要な上下入力の最小強度（支配軸スナップ前提で 0.48 → 0.35 へ緩和・実機感触で微調整可） */
const LADDER_GRAB_MIN_INPUT = 0.35;
const LADDER_GESTURE_SUPPRESS_RADIUS_X = 0.64;
const LADDER_REGRAB_COOLDOWN_SEC = 0.22;
let punchBufferTimer = 0;
let lastExitedLadder = null;
/** 直前の離脱方向（+1: 上端側へ離脱 / -1: 下端側へ離脱 / 0: ジャンプ脱出等）。反転方向の再吸着 CD 免除判定用 */
let lastExitedLadderDir = 0;
let ladderRegrabCooldown = 0;

/** 登り切り・降り切り・横離脱後の上下押しっぱなし連続昇降ロック（0:解除 / +1:上ロック / -1:下ロック） */
let ladderContinueLockDir = 0;

/** 通常接触ノックバックによる落下中フラグ（1被弾→連続2ダメージ防止用） */
let isKnockbackFalling = false;

/** ステージ開始・即リトライ・デバッグワープ検知用ガード（gameState.sessionId 一本化） */
let lastPlayerSessionId = -1;
let lastPlayerStageDef = null;

/**
 * プレイヤー現在位置が、同フロアに接続するはしごの上端・下端付近（|x - lad.x| < LADDER_GESTURE_SUPPRESS_RADIUS_X）にあるか判定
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
    if (Math.abs(x - lad.x) < LADDER_GESTURE_SUPPRESS_RADIUS_X) {
      return true;
    }
  }
  return false;
}

/**
 * はしご文脈フラグ（ladderCtxUp / ladderCtxDown）の算出・公開（文脈依存スナップ用）
 * 「その方向の吸着が、入力条件（|my| ゲート・角度比ゲート・my の符号）を除いて実際に成立しうるか」を、
 * updatePlayer 内のはしご吸着チェックと同一条件で鏡像評価する。判定の SSOT は吸着側に置き、
 * input.js は公開されたフラグでスナップ境界を選ぶだけにする。
 * 昇降中は両方向とも文脈あり（境界は上下とも現行値になり、昇降中の挙動は完全同一）。
 * @param {object} stageDef
 * @param {number} simTimeSec
 * @param {boolean} canJumpAndLadder
 */
function updateLadderContextFlags(stageDef, simTimeSec, canJumpAndLadder) {
  if (player.onLadder) {
    player.ladderCtxUp = true;
    player.ladderCtxDown = true;
    return;
  }
  let ctxUp = false;
  let ctxDown = false;
  if (canJumpAndLadder && player.vy <= 3.0 && stageDef && Array.isArray(stageDef.ladders)) {
    const ladders = stageDef.ladders;
    for (let i = 0; i < ladders.length; i++) {
      const lad = ladders[i];
      if (Math.abs(player.x - lad.x) >= LADDER_GRAB_RADIUS_X) continue;
      // 再吸着 CD 中のはしごは、反転免除に当たる方向だけ文脈が立つ（吸着側のスキップ条件の方向別鏡像）
      const cdBlocksUp = ladderRegrabCooldown > 0 && lad === lastExitedLadder && lastExitedLadderDir !== -1;
      const cdBlocksDown = ladderRegrabCooldown > 0 && lad === lastExitedLadder && lastExitedLadderDir !== 1;
      if (!ctxUp && !cdBlocksUp && ladderContinueLockDir !== 1) {
        const curTopY = getLadderCurrentTopY(lad, simTimeSec);
        if (player.y >= lad.yBottom - 0.35 && player.y <= curTopY - 0.20) {
          ctxUp = true;
        }
      }
      if (!ctxDown && !cdBlocksDown && ladderContinueLockDir !== -1) {
        if (
          isLadderConnectedToTop(lad, simTimeSec) &&
          player.y >= lad.yTop - 0.45 &&
          player.y <= lad.yTop + 0.45
        ) {
          ctxDown = true;
        }
      }
      if (ctxUp && ctxDown) break;
    }
  }
  player.ladderCtxUp = ctxUp;
  player.ladderCtxDown = ctxDown;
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
  box.x = player.x + player.facing * 0.58;
  box.y = player.y + 0.55;
  box.rx = isPower ? 1.12 : 0.82;
  box.ry = 0.70;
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
  player.z = Z_LAYERS.PLAYER;
  player.vx = 0;
  player.vy = 0;
  player.grounded = true;
  player.onLadder = null;
  player.onElevator = null;
  clearDownGesture();
  player.wasFalling = false;
  player.fallStartY = safe.y;
  isKnockbackFalling = false;
  ladderCeilingBlockFloorIdx = -1;
  airVisualOffsetY = 0;
  stepSoundTimer = 0;
  punchBufferTimer = 0;
  lastExitedLadder = null;
  lastExitedLadderDir = 0;
  ladderRegrabCooldown = 0;
  ladderContinueLockDir = 0;

  if (world3D.playerGroup) {
    world3D.playerGroup.position.set(player.x, player.y, Z_LAYERS.PLAYER);
  }
  spawnParticles(player.x, player.y + 0.5, Z_LAYERS.PLAYER, 0x38bdf8, 12, 4.2);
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
  clearDownGesture();
  resetGoalGestureSequence();
  resetHeroineGoalQuip();
  player.punchTimer = 0;
  punchBufferTimer = 0;
  lastExitedLadder = null;
  lastExitedLadderDir = 0;
  ladderRegrabCooldown = 0;
  ladderContinueLockDir = 0;
  isKnockbackFalling = false;
  workBuffers.punchBox.active = false;
  ladderCeilingBlockFloorIdx = -1;
  airVisualOffsetY = 0;
  stepSoundTimer = 0;

  player.deathTargetX = findSafeDeathX(player.x, player.currentFloorIdx, knockDir || -player.facing);
  player.deathZ = 0.54;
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
  sound.playGameOver(0.24);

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

  // 点滅無敵の扱い（タイムアウトのみ無敵貫通・ハイパー電池中でも高所落下／奈落ダメージは有効）
  if (!isTimeout) {
    if (player.invulnTimer > 0) {
      if (fromAbyss) {
        warpPlayerToSafeRecovery();
      }
      return;
    }
  }

  stageRuntime.tookDamageInStage = true;
  gameState.hp = Math.max(0, gameState.hp - 1);
  gameState.hudDirty = true;

  const pz = safeFinite(player.z, Z_LAYERS.PLAYER);
  if (isFallDamage || fromAbyss) {
    sound.playFallDamage();
    spawnParticles(player.x, Math.max(0, player.y + 0.4), pz, 0xfb7185, 16, 5.2);
    enqueueFloatText(player.x, Math.max(0.6, player.y + 0.4), options.label || 'FALL -1', 'rose');
  } else {
    sound.playHurt();
    spawnParticles(player.x, player.y + 0.5, pz, 0xf43f5e, 14, 5.0);
    enqueueFloatText(player.x, player.y + 0.45, options.label || 'OUCH!', 'rose');
  }

  if (gameState.hp <= 0) {
    finalizeGameOver(knockDir, fromAbyss);
    return;
  }

  // 残ライフあり：落下系は直前安全床へ即時復帰、通常接触はノックバック（75mは島転落防止のため控えめ）
  player.invulnTimer = PLAYER_INVULN_DURATION;
  gameState.shakeTimer = 0.24;
  punchBufferTimer = 0;
  lastExitedLadder = null;
  lastExitedLadderDir = 0;
  ladderRegrabCooldown = 0;
  ladderContinueLockDir = 0;

  if (isFallDamage || fromAbyss) {
    warpPlayerToSafeRecovery();
  } else {
    const isAbyssStage = Boolean(stageRuntime.stageDef && stageRuntime.stageDef.hasAbyss);
    player.onLadder = null;
    player.onElevator = null;
    clearDownGesture();
    player.vy = isAbyssStage ? 4.2 : 5.4;
    player.vx = (knockDir || -player.facing) * (isAbyssStage ? 1.8 : 3.4);
    player.grounded = false;
    player.coyoteTimer = 0;
    player.wasFalling = false;
    player.fallStartY = player.y;
    isKnockbackFalling = true;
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

  // 周回別ステージクリア基礎点 ＋ 有効な残タイムボーナス（タイム切れ再充填時は0、ハイパー2倍対象外・3D追従・4段非重複整列）
  const bonusX = hr
    ? (safeFinite(hr.clearPlayerX, hr.x - 0.85) + safeFinite(hr.clearFriendX, hr.x + 0.25)) * 0.5
    : player.x;
  const bonusBaseY = hr ? safeFinite(hr.y, player.y) : player.y;
  const extraLoops = Math.max(0, Math.floor(safeFinite(gameState.loop, 1)) - 1);
  const stageBase = SCORE_VALUES.STAGE_CLEAR_BASE + extraLoops * SCORE_VALUES.STAGE_CLEAR_LOOP_STEP;
  const timeBonus = stageRuntime.timedOutInStage ? 0 : Math.max(0, Math.floor(gameState.bonusTimer));
  const clearBonus = stageBase + timeBonus;
  addScore(clearBonus, bonusX, bonusBaseY + 1.08, `CLEAR +${clearBonus}!`, 'clearbonus', false);

  // 無傷クリア時：ノーダメージボーナスを最上段オフセット位置（hr.y + 1.40）で加算表示（3D追従・SE基準完全非重複）
  if (!stageRuntime.tookDamageInStage) {
    addScore(
      SCORE_VALUES.NO_DAMAGE_BONUS,
      bonusX,
      bonusBaseY + 1.40,
      `NO DAMAGE +${SCORE_VALUES.NO_DAMAGE_BONUS}!`,
      'nodmgbonus',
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
  clearHazardsOnStageClear(false);

  player.onLadder = null;
  player.onElevator = null;
  clearDownGesture();
  player.vx = 0;
  player.vy = 0;
  player.punchTimer = 0;
  punchBufferTimer = 0;
  lastExitedLadder = null;
  lastExitedLadderDir = 0;
  ladderRegrabCooldown = 0;
  ladderContinueLockDir = 0;
  isKnockbackFalling = false;
  workBuffers.punchBox.active = false;
  ladderCeilingBlockFloorIdx = -1;
  airVisualOffsetY = 0;
  stepSoundTimer = 0;
  if (hr) {
    player.y = hr.y;
  }

  if (world3D.playerGroup) world3D.playerGroup.visible = true;
  if (world3D.playerAura) world3D.playerAura.visible = false;
  releaseAllInputsSafe();

  initStageClearSequence(def);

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

  // 周回別周回クリア基礎点 ＋ 有効な残タイムボーナス（タイム切れ再充填時は0、ハイパー2倍対象外・3D追従） ＋ 回復前全快判定ボーナス
  const extraLoops = Math.max(0, Math.floor(safeFinite(gameState.loop, 1)) - 1);
  const loopBase = SCORE_VALUES.LOOP_CLEAR_BONUS + extraLoops * SCORE_VALUES.LOOP_CLEAR_LOOP_STEP;
  const timeBonus = stageRuntime.timedOutInStage ? 0 : Math.max(0, Math.floor(gameState.bonusTimer));
  const loopBonus = loopBase + timeBonus;
  addScore(loopBonus, bossCtrl.x, bossCtrl.y + 0.85, `LOOP CLEAR +${loopBonus}!`, 'clearbonus', false);

  // healPlayerOnLoopClear() 実行前に全快判定し、2 段目を最大 1 行で非重複表示（無傷＋全快は PERFECT +1000! へ統合）
  const isNoDamage = !stageRuntime.tookDamageInStage;
  const isFullHpBeforeHeal = gameState.hp >= gameState.maxHp;
  if (isNoDamage && isFullHpBeforeHeal) {
    const perfectBonus = SCORE_VALUES.NO_DAMAGE_BONUS + SCORE_VALUES.FULL_HP_BONUS;
    addScore(
      perfectBonus,
      bossCtrl.x,
      bossCtrl.y + 1.75,
      `PERFECT +${perfectBonus}!`,
      'nodmgbonus',
      false
    );
  } else if (isNoDamage) {
    addScore(
      SCORE_VALUES.NO_DAMAGE_BONUS,
      bossCtrl.x,
      bossCtrl.y + 1.75,
      `NO DAMAGE +${SCORE_VALUES.NO_DAMAGE_BONUS}!`,
      'nodmgbonus',
      false
    );
  } else if (isFullHpBeforeHeal) {
    addScore(
      SCORE_VALUES.FULL_HP_BONUS,
      bossCtrl.x,
      bossCtrl.y + 1.75,
      `FULL HP +${SCORE_VALUES.FULL_HP_BONUS}!`,
      'nodmgbonus',
      false
    );
  }
  healPlayerOnLoopClear();

  sound.playClear(true, 0.16);

  // 遅延崩落中の杭プラグ（7本目抜去から 0.48s 未満で 8本目抜去時）を即時開放し崩落中の点滅残存を根絶
  for (let i = 0; i < entities.rivets.length; i++) {
    const r = entities.rivets[i];
    if (r && r.pulled && r.holeOpen === false) {
      r.holeOpen = true;
      r.holeDelay = 0;
      openRivetHoleVisual(r);
    }
  }

  triggerCenterFloorCollapseVisual();
  clearHazardsOnStageClear(true);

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
  clearDownGesture();
  player.vx = 0;
  player.vy = 0;
  player.punchTimer = 0;
  punchBufferTimer = 0;
  lastExitedLadder = null;
  lastExitedLadderDir = 0;
  ladderRegrabCooldown = 0;
  ladderContinueLockDir = 0;
  isKnockbackFalling = false;
  workBuffers.punchBox.active = false;
  ladderCeilingBlockFloorIdx = -1;
  airVisualOffsetY = 0;
  stepSoundTimer = 0;
  if (Math.abs(player.x) < 2.25) {
    player.x = player.x < 0 ? -2.95 : 2.95;
  }

  if (world3D.playerGroup) world3D.playerGroup.visible = true;
  if (world3D.playerAura) world3D.playerAura.visible = false;
  releaseAllInputsSafe();

  // 6F 着地後にゴールジェスチャー＆ループ別お祝いメッセージを発火するため初期化
  initRivetReunionState();
  if (world3D.bossAnim) {
    world3D.bossAnim.play('Jump', { loop: THREE.LoopOnce, timeScale: 0.9, fade: 0.06, force: true });
  }

  gameState.afterglowTimer = AFTERGLOW_RIVET_COLLAPSE_MS * 0.001;
}

/* ============================================================================
 * 6. 100m 光る杭（Rivet）引き抜き判定 ＆ 遅延崩落更新（歩行跨ぎ／パンチ両対応）
 * ========================================================================== */

/**
 * 100m 抜かれた杭の遅延崩落タイマーを固定物理ステップで更新
 * （遅延崩落中の点滅・ガタつき演出は world.js 側 28Hz へ一本化）
 * @param {number} dt 秒
 */
function updateRivetHoleDelays(dt) {
  if (entities.rivets.length === 0) return;
  for (let i = 0; i < entities.rivets.length; i++) {
    const r = entities.rivets[i];
    if (!r.pulled || r.holeOpen !== false) continue;

    r.holeDelay = Math.max(0, safeFinite(r.holeDelay, 0) - dt);

    if (r.holeDelay <= 0) {
      r.holeOpen = true;
      openRivetHoleVisual(r);
      spawnParticles(r.x, r.y - 0.12, Z_LAYERS.RIVET, 0xfde047, 8, 3.6);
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
      // 1〜7本目：ボルト即消失＋床プラグ遅延崩落＋中央床ガタつき微振動（文字ゼロ直感伝達）
      r.holeOpen = false;
      r.holeDelay = RIVET_HOLE_DELAY_SEC;
      stageRuntime.rivetTremorTimer = 0.22;
      applyRivetPulledVisual(r);
      const plugGroup = world3D.rivetPlugMap ? world3D.rivetPlugMap.get(r.id) : null;
      if (plugGroup) {
        plugGroup.visible = true;
      }
    }

    sound.playRivetPull();
    spawnParticles(r.x, r.y + 0.18, Z_LAYERS.RIVET, 0xfef08a, 14, 5.5);
    addScore(
      SCORE_VALUES.RIVET_PULL,
      r.x,
      isFinalRivet ? (r.y - 0.50) : (r.y + 0.35),
      `${stageRuntime.pulledRivetCount}/${totalRivets} +${SCORE_VALUES.RIVET_PULL}`,
      'yellow'
    );

    // パンチによる 1〜7 本目杭抜きは 1 パンチ同時撃破カウンタへ加算（2 体目以降固定 +100）
    if (hitByPunch && !isFinalRivet) {
      stageRuntime.punchHitCount += 1;
      if (stageRuntime.punchHitCount >= 2) {
        const multiLabel = stageRuntime.punchHitCount === 2 ? 'DOUBLE HIT!' : 'MULTI HIT!';
        addScore(
          SCORE_VALUES.DOUBLE_HIT_BONUS,
          r.x,
          r.y + 0.72,
          `${multiLabel} +${SCORE_VALUES.DOUBLE_HIT_BONUS}`,
          'amber',
          false
        );
      }
    }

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

  // ステージ開始・即リトライ・デバッグワープ時に一時入力バッファ＆はしご再吸着保護を sessionId 連動で確実初期化
  const curSessionId = Math.floor(safeFinite(gameState.sessionId, 0));
  if (curSessionId !== lastPlayerSessionId || stageDef !== lastPlayerStageDef) {
    lastPlayerSessionId = curSessionId;
    lastPlayerStageDef = stageDef;
    punchBufferTimer = 0;
    lastExitedLadder = null;
    lastExitedLadderDir = 0;
    ladderRegrabCooldown = 0;
    ladderContinueLockDir = 0;
    isKnockbackFalling = false;
    ladderCeilingBlockFloorIdx = -1;
    airVisualOffsetY = 0;
    stepSoundTimer = 0;
  }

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
  if (punchBufferTimer > 0) punchBufferTimer = Math.max(0, punchBufferTimer - safeDt);
  if (ladderRegrabCooldown > 0) {
    ladderRegrabCooldown = Math.max(0, ladderRegrabCooldown - safeDt);
    if (ladderRegrabCooldown <= 0) {
      lastExitedLadder = null;
      lastExitedLadderDir = 0;
    }
  }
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

  // パンチ先行入力バッファ取り込み（0.14 秒・はしご中のジャンプ脱出全押し順にも対応）
  if (inputState.punchPressed) {
    inputState.punchPressed = false;
    punchBufferTimer = PLAYER_PUNCH_BUFFER_TIME;
  }

  // パンチ発火（振り向き即時 facing 同期・ジェスチャー即キャンセル・同時撃破カウンタ初期化・パンチ連番更新・空中ブースト抑制）
  if (punchBufferTimer > 0 && player.punchCooldown <= 0 && !player.onLadder) {
    punchBufferTimer = 0;
    if (absMx > 0.10) {
      player.facing = mx > 0 ? 1 : -1;
    }
    clearDownGesture(true);
    stageRuntime.punchHitCount = 0;
    stageRuntime.punchSeq += 1;
    player.punchTimer = PLAYER_PUNCH_DURATION;
    player.punchCooldown = PLAYER_PUNCH_COOLDOWN;
    sound.playPunch();
    if (world3D.playerAnim) {
      world3D.playerAnim.play('Punch', {
        loop: THREE.LoopOnce,
        timeScale: 1.95,
        fade: 0.05,
        force: true
      });
    }
    const punchBoost = player.grounded ? 1.8 : 0.6;
    player.vx = sanitizeVelocity(player.vx + player.facing * punchBoost, 12);
  }

  // 上下押しっぱなし連続昇降ロックの解除判定（入力緩和または横移行で即解除）
  if (!player.onLadder && ladderContinueLockDir !== 0) {
    if (ladderContinueLockDir === 1 && (my < 0.32 || absMy < absMx * 0.72)) {
      ladderContinueLockDir = 0;
    } else if (ladderContinueLockDir === -1 && (my > -0.32 || absMy < absMx * 0.72)) {
      ladderContinueLockDir = 0;
    }
  }

  // 50m 反転コンベアの押し流し速度を先行取得（通常移動で参照）
  let currentConveyorVx = 0;
  if (player.grounded && !player.onLadder && !player.onElevator && stageRuntime.conveyorStates.length > 0) {
    for (let i = 0; i < stageRuntime.conveyorStates.length; i++) {
      const cs = stageRuntime.conveyorStates[i];
      if (cs.floorIdx === player.currentFloorIdx) {
        currentConveyorVx = cs.dir * cs.speed;
        break;
      }
    }
  }

  // はしご文脈フラグの算出・公開（文脈依存スナップ用。この時点の状態で、直後の吸着判定と同一条件を鏡像評価）
  updateLadderContextFlags(stageDef, simTimeSec, canJumpAndLadder);

  // --------------------------------------------------------------------------
  // 1) はしごのマグネット吸着チェック（固定＆50m 電動伸縮はしご両対応・連続昇降ロック付）
  //    入力は支配軸スナップ済み（input.js v1.6）のため角度比ゲートは意図分離として自明に働く。
  //    旧コンベア逆らい緩和分岐はスナップ下で標準条件を上回る場面が消滅したため統合・削除済み。
  // --------------------------------------------------------------------------
  if (
    !player.onLadder &&
    canJumpAndLadder &&
    absMy > LADDER_GRAB_MIN_INPUT &&
    absMy >= absMx * 0.72 &&
    player.vy <= 3.0
  ) {
    // 反転方向（来た方向へ戻る入力）の再吸着は CD 免除（連続昇降防止はロック側で担保）
    const isReversalRegrab =
      (lastExitedLadderDir === 1 && my < -LADDER_GRAB_MIN_INPUT) ||
      (lastExitedLadderDir === -1 && my > LADDER_GRAB_MIN_INPUT);
    const ladders = stageDef.ladders;
    for (let i = 0; i < ladders.length; i++) {
      const lad = ladders[i];
      if (ladderRegrabCooldown > 0 && lad === lastExitedLadder && !isReversalRegrab) continue;
      const distToLadderX = Math.abs(player.x - lad.x);
      if (distToLadderX >= LADDER_GRAB_RADIUS_X) continue;

      const curTopY = getLadderCurrentTopY(lad, simTimeSec);
      const topConnected = isLadderConnectedToTop(lad, simTimeSec);

      // 下から上へ登り始める
      if (
        ladderContinueLockDir !== 1 &&
        my > LADDER_GRAB_MIN_INPUT &&
        player.y >= lad.yBottom - 0.35 &&
        player.y <= curTopY - 0.20
      ) {
        player.onLadder = lad;
        player.onElevator = null;
        player.grounded = false;
        isKnockbackFalling = false;
        clearDownGesture();
        punchBufferTimer = 0;
        player.vx = 0;
        player.vy = 0;
        player.wasFalling = false;
        player.fallStartY = player.y;
        ladderCeilingBlockFloorIdx = -1;
        break;
      }

      // 上階から下へ降り始める（伸縮はしごは上端接続中のみ降りられる）
      if (
        ladderContinueLockDir !== -1 &&
        my < -LADDER_GRAB_MIN_INPUT &&
        topConnected &&
        player.y >= lad.yTop - 0.45 &&
        player.y <= lad.yTop + 0.45
      ) {
        player.onLadder = lad;
        player.onElevator = null;
        player.y = lad.yTop - 0.14;
        player.grounded = false;
        isKnockbackFalling = false;
        clearDownGesture();
        punchBufferTimer = 0;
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

    player.x = expLerp(player.x, lad.x, 24, safeDt);
    player.y += my * PLAYER_LADDER_SPEED * safeDt;
    clearDownGesture();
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
      lastExitedLadder = lad;
      lastExitedLadderDir = 0;
      ladderRegrabCooldown = LADDER_REGRAB_COOLDOWN_SEC;
      ladderContinueLockDir = 0;
      player.vx = mx * 4.4;
      if (absMx > 0.10) {
        player.facing = mx > 0 ? 1 : -1;
      }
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
      // 上階へ登り切り（上押しっぱなしによる連続登り防止ロック付与・はしご中の誤パンチ予約を破棄）
      player.y = lad.yTop;
      player.currentFloorIdx = lad.toFloor;
      player.onLadder = null;
      punchBufferTimer = 0;
      lastExitedLadder = lad;
      lastExitedLadderDir = 1;
      ladderRegrabCooldown = LADDER_REGRAB_COOLDOWN_SEC;
      ladderContinueLockDir = 1;
      player.grounded = true;
      player.fallStartY = player.y;
      tryRecordCurrentSafePoint(stageDef);
    } else if (player.y <= lad.yBottom) {
      // 下階へ降り切り（下押しっぱなしによる連続降り・誤ジェスチャー防止ロック付与・はしご中の誤パンチ予約を破棄）
      player.y = lad.yBottom;
      player.currentFloorIdx = lad.fromFloor;
      player.onLadder = null;
      punchBufferTimer = 0;
      lastExitedLadder = lad;
      lastExitedLadderDir = -1;
      ladderRegrabCooldown = LADDER_REGRAB_COOLDOWN_SEC;
      ladderContinueLockDir = -1;
      player.grounded = true;
      player.fallStartY = player.y;
      tryRecordCurrentSafePoint(stageDef);
    } else if (
      topConnected &&
      (lad.yTop - player.y) <= 0.36 &&
      absMx > 0.50 &&
      absMx > absMy * 1.15 &&
      my >= -0.15
    ) {
      // 上端付近での横スムーズ離脱（下押し中の誤離脱防止＋直前同一はしご限定 CD＋上ロック・はしご中の誤パンチ予約を破棄）
      const targetFl = stageDef.floors[lad.toFloor];
      const landY = targetFl ? getFloorY(targetFl, player.x) : lad.yTop;
      player.y = landY;
      player.currentFloorIdx = lad.toFloor;
      player.onLadder = null;
      punchBufferTimer = 0;
      lastExitedLadder = lad;
      lastExitedLadderDir = 1;
      ladderRegrabCooldown = LADDER_REGRAB_COOLDOWN_SEC;
      ladderContinueLockDir = 1;
      player.grounded = true;
      player.wasFalling = false;
      player.fallStartY = landY;
      player.facing = mx > 0 ? 1 : -1;
      tryRecordCurrentSafePoint(stageDef);
    } else if (
      (player.y - lad.yBottom) <= 0.36 &&
      absMx > 0.50 &&
      absMx > absMy * 1.15 &&
      my <= 0.15
    ) {
      // 下端付近での横スムーズ離脱（上押し中の誤即離脱防止＋直前同一はしご限定 CD＋下ロック・はしご中の誤パンチ予約を破棄）
      const targetFl = stageDef.floors[lad.fromFloor];
      const landY = targetFl ? getFloorY(targetFl, player.x) : lad.yBottom;
      player.y = landY;
      player.currentFloorIdx = lad.fromFloor;
      player.onLadder = null;
      punchBufferTimer = 0;
      lastExitedLadder = lad;
      lastExitedLadderDir = -1;
      ladderRegrabCooldown = LADDER_REGRAB_COOLDOWN_SEC;
      ladderContinueLockDir = -1;
      player.grounded = true;
      player.wasFalling = false;
      player.fallStartY = landY;
      player.facing = mx > 0 ? 1 : -1;
      tryRecordCurrentSafePoint(stageDef);
    }

    // はしご昇降時の 0.18 秒周期足音
    if (player.onLadder && absMy > 0.15) {
      stepSoundTimer -= safeDt;
      if (stepSoundTimer <= 0) {
        stepSoundTimer = STEP_SOUND_INTERVAL_SEC;
        if (typeof sound.playStep === 'function') {
          sound.playStep(true);
        }
      }
    } else {
      stepSoundTimer = Math.min(stepSoundTimer, 0.04);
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
      ladderContinueLockDir !== -1 &&
      my < -0.60 &&
      absMy > absMx * 1.45 &&
      !isNearAnyFloorLadder(stageDef, player.currentFloorIdx, player.x);

    syncDownGesture(wantDownGesture);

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

    // 50m 反転コンベアの押し流し速度（先行取得値を再利用）
    const conveyorVx = currentConveyorVx;

    if (player.grounded) {
      player.coyoteTimer = PLAYER_COYOTE_TIME;
    }

    // ジャンプ発火（登り切り直後のジャンプ空中掴みを即許可するため連続昇降ロックを解除）
    if (player.jumpBufferTimer > 0 && player.coyoteTimer > 0 && canJumpAndLadder) {
      player.vy = PLAYER_JUMP_VY;
      player.grounded = false;
      player.onElevator = null;
      isKnockbackFalling = false;
      clearDownGesture();
      ladderContinueLockDir = 0;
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

      // エレベーターから隣接島フロアへのスムーズな水平移乗（段差許容 0.45）
      const steppingOffElevToFloor =
        Boolean(ridingElev) &&
        Math.abs(player.y - floorY) < 0.45 &&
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
        const wasKnockbackFall = isKnockbackFalling;

        player.y = floorY;
        player.vy = 0;
        player.grounded = true;
        player.onElevator = null;
        player.currentFloorIdx = i;
        player.wasFalling = false;
        player.fallStartY = floorY;
        isKnockbackFalling = false;
        ladderCeilingBlockFloorIdx = -1;
        landedOnSolidFloor = true;

        // 高所落下ダメージ判定（離陸点基準 >= 2.30 ユニット・点滅無敵または接触ノックバック落下時はノーダメージ／ハイパー中も有効）
        if (fallDist >= PLAYER_FALL_DAMAGE_THRESHOLD && player.invulnTimer <= 0 && !wasKnockbackFall) {
          hurtPlayer(-player.facing, { isFallDamage: true, fromAbyss: false, label: 'FALL -1' });
          return;
        }

        tryRecordCurrentSafePoint(stageDef);
        break;
      }
    }

    // ------------------------------------------------------------------------
    // 4) 75m 循環エレベーター着地キャッチ判定（クッション着地・落下ダメージ無効・横猶予 +0.26）
    // ------------------------------------------------------------------------
    if (!landedOnSolidFloor && !ridingElev && stageRuntime.elevatorPlatforms.length > 0 && player.vy <= 0) {
      const plats = stageRuntime.elevatorPlatforms;
      for (let i = 0; i < plats.length; i++) {
        const plat = plats[i];
        if (Math.abs(plat.y - plat.prevY) > 1.8) continue;
        if (Math.abs(player.x - plat.x) > plat.halfWidth + 0.26) continue;

        if (prevY >= plat.prevY - 0.26 && player.y <= plat.y + 0.16) {
          player.y = plat.y;
          player.vy = 0;
          player.grounded = true;
          player.onElevator = plat;
          player.wasFalling = false;
          player.fallStartY = plat.y;
          isKnockbackFalling = false;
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
        if (isKnockbackFalling) {
          isKnockbackFalling = false;
          player.invulnTimer = Math.max(player.invulnTimer, 0.65);
          warpPlayerToSafeRecovery();
          return;
        }
        hurtPlayer(-player.facing, { isFallDamage: true, fromAbyss: true, label: 'FALL -1' });
        return;
      }
    } else if (player.y < 0) {
      // 1F は常に地面（25m/50m/100m）
      const floor0 = stageDef.floors[0];
      const f0Y = floor0 ? getFloorY(floor0, player.x) : 0;
      const fallDist = player.wasFalling ? (player.fallStartY - f0Y) : 0;
      const wasKnockbackFall = isKnockbackFalling;
      player.y = f0Y;
      player.vy = 0;
      player.grounded = true;
      player.currentFloorIdx = 0;
      player.wasFalling = false;
      player.fallStartY = f0Y;
      isKnockbackFalling = false;
      ladderCeilingBlockFloorIdx = -1;

      if (fallDist >= PLAYER_FALL_DAMAGE_THRESHOLD && player.invulnTimer <= 0 && !wasKnockbackFall) {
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
      clearDownGesture();
    }

    // 通常歩行時の 0.18 秒周期足音
    if (player.grounded && !player.isCrouching && Math.abs(player.vx) > 0.55) {
      stepSoundTimer -= safeDt;
      if (stepSoundTimer <= 0) {
        stepSoundTimer = STEP_SOUND_INTERVAL_SEC;
        if (typeof sound.playStep === 'function') {
          sound.playStep(false);
        }
      }
    } else {
      stepSoundTimer = Math.min(stepSoundTimer, 0.04);
    }

    // 向き・アニメーション更新（ジェスチャー中はカメラ正面へ回転）
    const activeGesture = getActiveDownGesture();
    const targetRotY = (player.isCrouching && activeGesture !== null)
      ? 0
      : (player.facing > 0 ? Math.PI * 0.5 : -Math.PI * 0.5);
    if (world3D.playerGroup) {
      world3D.playerGroup.rotation.y = expLerpAngle(world3D.playerGroup.rotation.y, targetRotY, 16, safeDt);
    }

    if (world3D.playerAnim && player.punchTimer <= 0) {
      if (!player.grounded) {
        // 空中パンチ終了後は構えっぱなしにせず滑らかに腕を下ろす
        if (world3D.playerAnim.currentName === 'Punch') {
          world3D.playerAnim.play('Idle', { fade: 0.14 });
        }
      } else if (player.isCrouching && activeGesture !== null) {
        world3D.playerAnim.play(activeGesture, { loop: THREE.LoopRepeat, fade: 0.12 });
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
  // 6) 3D プレイヤー位置・無敵点滅・ハイパー電池オーラ同期（残り警告専用点滅・6層 Z レーン統一）
  // --------------------------------------------------------------------------
  const targetZ = player.onLadder ? Z_LAYERS.PLAYER_LADDER : Z_LAYERS.PLAYER;
  player.z = expLerp(safeFinite(player.z, Z_LAYERS.PLAYER), targetZ, 22, safeDt);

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
  // 8) オイル炉（炎）接触チェック（25m 1F左端 / 50m 3F中央：判定 0.44×0.55）
  // --------------------------------------------------------------------------
  for (let i = 0; i < stageDef.furnaces.length; i++) {
    const fn = stageDef.furnaces[i];
    if (Math.abs(player.x - fn.x) < 0.44 && Math.abs((player.y + 0.45) - (fn.y + 0.65)) < 0.55) {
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
 * 8. 余韻（Afterglow）専用アニメーション再エクスポート（main.js 互換維持）
 * ========================================================================== */

export {
  updatePlayerGameOverAnim,
  updatePlayerStageClearAnim,
  updatePlayerRivetCollapseAnim
} from './presentation.js?v=1';