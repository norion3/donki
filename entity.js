/**
 * entity.js
 * @version v1.13 (Unified Spiky Stun Grace, High-Volt Magenta VFX & Rivet Hole Trap Escape - Phase 4)
 * @changes
 *   - updateEnemies() のトゲ敵 1 発目ひるみ中における接触猶予を en.stunTimer > 0.25 → en.stunTimer > 0（0.45s 全体）へ統一
 *   - updateConveyorsAndCans() の 50m 高圧缶における粉砕・弾かれパーティクル色を 0xe879f9、弾かれ文字 HARD! のトーンを 'rose' へ同期
 *   - 開いた杭穴内部の判定ヘルパー findPulledRivetHoleAt(floorIdx, x) を追加し、updateEnemies() および updateFireballs() で穴開通瞬間に真上に居た個体を近い外側へ自然脱出させて高速反転固着を根絶
 *
 * Tier 3 業務モジュール：全4ステージのギミック・敵・アイテム・制限時間の統合更新（ボスAIは boss_ai.js、台詞演出は presentation.js へ委譲）
 */

import {
  Z_LAYERS,
  PLAYER_STOMP_VY,
  POWER_UP_DURATION,
  FLOATING_BATTERY_Y_OFFSET,
  FLOATING_BATTERY_PICKUP_RY,
  FLOATING_BATTERY_BOB_AMP,
  SCORE_VALUES,
  BONUS_TIMER_STEP,
  BONUS_TIMER_INTERVAL_SEC,
  BONUS_TIMER_REFILL,
  STAGE_SPAWNED_SCORE_CAP,
  getLoopDifficulty,
  clamp,
  safeFinite
} from './constants.js?v=1';

import {
  getFloorY,
  getFloorSlopeDir,
  isSolidFloorAt,
  isPointOverPulledRivetHole,
  isLadderConnectedToTop,
  getLadderCurrentTopY
} from './stages.js?v=1';

import {
  gameState,
  player,
  stageRuntime,
  entities,
  workBuffers,
  swapRemoveAt,
  addScore,
  enqueueFloatText
} from './world_state.js?v=1';

import { sound } from './audio.js?v=1';
import { getSpikyDamagedMaterial } from './materials.js?v=1';
import {
  spawnParticles,
  removeEntityMesh,
  spawnFireballEntity,
  spawnEnergyCanEntity,
  spawnPickupEntity,
  updateElevatorPlatforms
} from './world.js?v=1';

import {
  expLerp,
  intersectsPointBox2D
} from './physics.js?v=1';

import {
  updateAmbientQuips
} from './presentation.js?v=1';

import {
  updateBoss
} from './boss_ai.js?v=1';

import {
  getPunchHitbox,
  hurtPlayer,
  triggerTimeoutHit
} from './player_ctrl.js?v=1';

/** 75m バウンドジャッキ着地音用の個体固定連番IDカウンタ */
let nextJackSoundId = 0;

/** 1回の滞空（着地・はしご・リフト乗車・sessionId 更新でリセット）における連続飛び越え回数 */
let airJumpOverCount = 0;
let lastEntitySessionId = -1;

/** 100m 開始時 8 本杭下→上ウェーブ脈動＆小粒子誘導タイムライン定数（秒） */
const RIVET_WAVE_BASE_DELAY_SEC = 0.05;
const RIVET_WAVE_TIER_STEP_SEC = 0.13;
const RIVET_WAVE_PULSE_DUR_SEC = 0.24;

/* ============================================================================
 * 0. 共通ヘルパー（同フロア近接 Z 回避・1パンチ同時撃破・無限湧き 1個体1得点・滞空コンボ・安全パンチ反動）
 * ========================================================================== */

/**
 * 同フロア上の生存木箱との横方向近接判定（ゼロアロケーション）
 * @param {number} floorIdx
 * @param {number} x
 * @param {number} threshold
 * @returns {boolean}
 */
function hasSameFloorCrateNear(floorIdx, x, threshold) {
  const crates = entities.crates;
  for (let i = 0; i < crates.length; i++) {
    const cr = crates[i];
    if (cr.alive && cr.floorIdx === floorIdx && Math.abs(x - cr.x) < threshold) {
      return true;
    }
  }
  return false;
}

/**
 * 同フロア上の生存巡回敵との横方向近接判定（ゼロアロケーション）
 * @param {number} floorIdx
 * @param {number} x
 * @param {number} threshold
 * @returns {boolean}
 */
function hasSameFloorEnemyNear(floorIdx, x, threshold) {
  const enemies = entities.enemies;
  for (let i = 0; i < enemies.length; i++) {
    const en = enemies[i];
    if (en.alive && en.floorIdx === floorIdx && Math.abs(x - en.x) < threshold) {
      return true;
    }
  }
  return false;
}

/**
 * 同フロア上を転がる生存タルとの横方向近接判定（ゼロアロケーション）
 * @param {number} floorIdx
 * @param {number} x
 * @param {number} threshold
 * @returns {boolean}
 */
function hasSameFloorBarrelNear(floorIdx, x, threshold) {
  const barrels = entities.barrels;
  for (let i = 0; i < barrels.length; i++) {
    const b = barrels[i];
    if (
      b.alive &&
      !b.onLadderDrop &&
      !b.falling &&
      !b.dropBounce &&
      b.floorIdx === floorIdx &&
      Math.abs(x - b.x) < threshold
    ) {
      return true;
    }
  }
  return false;
}

/**
 * 同フロア上を移動する生存エネルギー缶との横方向近接判定（ゼロアロケーション）
 * @param {number} floorIdx
 * @param {number} x
 * @param {number} threshold
 * @returns {boolean}
 */
function hasSameFloorCanNear(floorIdx, x, threshold) {
  const cans = entities.cans;
  for (let i = 0; i < cans.length; i++) {
    const c = cans[i];
    if (c.alive && !c.falling && c.floorIdx === floorIdx && Math.abs(x - c.x) < threshold) {
      return true;
    }
  }
  return false;
}

/**
 * 同フロア上を移動する生存火の玉ボットとの横方向近接判定（ゼロアロケーション）
 * @param {number} floorIdx
 * @param {number} x
 * @param {number} threshold
 * @returns {boolean}
 */
function hasSameFloorFireballNear(floorIdx, x, threshold) {
  const fireballs = entities.fireballs;
  for (let i = 0; i < fireballs.length; i++) {
    const fb = fireballs[i];
    if (fb.alive && !fb.onLadder && fb.floorIdx === floorIdx && Math.abs(x - fb.x) < threshold) {
      return true;
    }
  }
  return false;
}

/**
 * 指定フロア・X座標が開いた杭穴（holeOpen !== false）の内部にある場合、該当杭オブジェクトを返す（ゼロアロケーション）
 * @param {number} floorIdx
 * @param {number} x
 * @returns {object|null}
 */
function findPulledRivetHoleAt(floorIdx, x) {
  const rivets = entities.rivets;
  if (!rivets || rivets.length === 0) return null;
  for (let i = 0; i < rivets.length; i++) {
    const r = rivets[i];
    if (r.pulled && r.holeOpen !== false && r.floorIdx === floorIdx) {
      if (Math.abs(x - r.x) < r.holeHalfWidth) {
        return r;
      }
    }
  }
  return null;
}

/**
 * 1 回のパンチ振り内での同時複数撃破を記録し、2 体目以降へ固定 +100 ボーナスを加算する
 * @param {number} wx
 * @param {number} wy
 */
function registerPunchHit(wx, wy) {
  stageRuntime.punchHitCount += 1;
  if (stageRuntime.punchHitCount >= 2) {
    const multiLabel = stageRuntime.punchHitCount === 2 ? 'DOUBLE HIT!' : 'MULTI HIT!';
    addScore(
      SCORE_VALUES.DOUBLE_HIT_BONUS,
      wx,
      wy,
      `${multiLabel} +${SCORE_VALUES.DOUBLE_HIT_BONUS}`,
      'amber',
      false
    );
  }
}

/**
 * プレイヤーの反動先 0.45u に危険領域（島端・杭穴・オイル炉・リフト乗車中）があるか判定
 * @param {object} stageDef
 * @param {number} recoilDir
 * @returns {boolean}
 */
function isBackProbeUnsafe(stageDef, recoilDir) {
  const probeX = player.x + recoilDir * 0.45;
  const fl = stageDef && stageDef.floors ? stageDef.floors[player.currentFloorIdx] : null;

  if (
    Boolean(player.onElevator) ||
    !fl ||
    !isSolidFloorAt(fl, probeX, entities.rivets, stageRuntime.isCollapsed, 0.05) ||
    isPointOverPulledRivetHole(player.currentFloorIdx, probeX, entities.rivets)
  ) {
    return true;
  }

  if (stageDef && stageDef.furnaces && stageDef.furnaces.length > 0) {
    for (let f = 0; f < stageDef.furnaces.length; f++) {
      const fn = stageDef.furnaces[f];
      if (fn.floorIdx === player.currentFloorIdx && Math.abs(probeX - fn.x) < 0.65) {
        return true;
      }
    }
  }

  return false;
}

/**
 * 硬い敵（鉄タル・高圧缶・ジャッキ・火の玉）に通常パンチが弾かれた際の反動を安全適用
 * - 基本反動を 2.0 へ軽減し、背後 0.45u が島端・杭穴・オイル炉（あるいはリフト乗車中）なら 0.6 へ抑制して自爆落下／火傷を防止
 * - 同一サブステップ内の後続エンティティ貫通・二重反動を防ぐため workBuffers.punchBox.active を即時 false 化
 * @param {object} stageDef
 */
function applySafePunchRecoil(stageDef) {
  player.punchTimer = 0;
  workBuffers.punchBox.active = false;
  const recoilDir = player.facing >= 0 ? -1 : 1;
  player.vx = recoilDir * (isBackProbeUnsafe(stageDef, recoilDir) ? 0.6 : 2.0);
}

/**
 * 無限湧きするタル・缶・ジャッキ・火の玉の得点加算を一元処理する
 * - 各個体に scoredPoints（獲得済み点）と countedForCap（1体1カウント）を保持し、
 *   飛び越え→破壊の二重取り・ハイパー切替時の点数ズレ・0点時の嘘スコア表示を完全防止
 * - 1ステージの無限湧き得点上限（STAGE_SPAWNED_SCORE_CAP）到達後は未カウント個体からの得点を遮断
 *
 * @param {object} entity 対象エンティティ（barrel / can / jack / fireball）
 * @param {number} basePts 基本点（ハイパー倍率前）
 * @param {boolean} isPower 現在ハイパー電池中か
 * @param {number} wx フローティングテキスト用ワールドX
 * @param {number} wy フローティングテキスト用ワールドY
 * @param {string} labelPrefix 表示ラベル接頭辞（例: 'SMASH!' / 'JUMP!'）
 * @param {'amber'|'sky'|'yellow'|'rose'|'emerald'|'pink'|'purple'} tone 通常時の色トーン
 * @param {boolean} showLabelWhenZero 加算点0でもラベル単体（点数なし）を表示するか
 * @returns {number} 実際に加算された点数
 */
function awardSpawnedEntityScore(
  entity,
  basePts,
  isPower,
  wx,
  wy,
  labelPrefix,
  tone = 'amber',
  showLabelWhenZero = true
) {
  const safeBase = Number.isFinite(basePts) ? Math.max(0, Math.floor(basePts)) : 0;
  const targetPts = safeBase * (isPower ? 2 : 1);
  const prevScored = safeFinite(entity.scoredPoints, 0);
  const rawDelta = Math.max(0, targetPts - prevScored);

  const alreadyCounted = Boolean(entity.countedForCap);
  let actualDelta = 0;

  if (rawDelta > 0) {
    if (alreadyCounted) {
      actualDelta = rawDelta;
    } else if (stageRuntime.spawnedScoreCount < STAGE_SPAWNED_SCORE_CAP) {
      entity.countedForCap = true;
      stageRuntime.spawnedScoreCount += 1;
      actualDelta = rawDelta;
    }
  }

  const displayTone = isPower ? 'yellow' : tone;

  if (actualDelta > 0) {
    entity.scoredPoints = prevScored + actualDelta;
    const text = labelPrefix ? `${labelPrefix} +${actualDelta}` : `+${actualDelta}`;
    addScore(actualDelta, wx, wy, text, displayTone, false);
  } else if (showLabelWhenZero && labelPrefix) {
    enqueueFloatText(wx, wy, labelPrefix, displayTone);
  }

  return actualDelta;
}

/**
 * 1回の滞空における飛び越えボーナス（2個目以降は DOUBLE! として基本点 +100＆上段オフセット）を加算
 * @param {object} entity
 * @param {number} basePts
 * @param {boolean} isPower
 * @param {number} baseWy
 * @returns {number} 実際に加算された点数
 */
function awardJumpOverScore(entity, basePts, isPower, baseWy) {
  airJumpOverCount += 1;
  const isDouble = airJumpOverCount >= 2;
  const effectiveBase = isDouble ? basePts + 100 : basePts;
  const label = isDouble ? 'DOUBLE!' : 'JUMP!';
  const tone = isDouble ? 'amber' : 'sky';
  const wy = isDouble ? player.y + 0.78 : baseWy;
  return awardSpawnedEntityScore(entity, effectiveBase, isPower, player.x, wy, label, tone, false);
}

/* ============================================================================
 * 1. ボーナス制限時間 ＆ ハイパー電池タイマー更新（固定物理ステップ同期）
 * ========================================================================== */

/**
 * ハイパー電池残り時間とアーケード準拠ボーナス制限時間（BONUS）を仮想時計刻みで更新
 * @param {number} dt 秒（固定サブステップ）
 * @param {object} diff 周回難易度設定
 * @param {boolean} inReadyGrace 開始直後 0.65s 初手猶予中か
 */
function updateStageTimers(dt, diff, inReadyGrace) {
  gameState.elapsedStageSec += dt;

  // ハイパー電池パワータイマー
  if (gameState.powerTimer > 0) {
    gameState.powerTimer = Math.max(0, gameState.powerTimer - dt);
    gameState.hudDirty = true;
  }

  // 開始直後の初手猶予（0.65s）中はボーナス制限時間のカウントダウンを猶予
  if (inReadyGrace) return;

  // ボーナス制限時間カウントダウン（周回別間隔で 100 減少、0 でタイムアウト1ダメージ＋1500再充填）
  const intervalSec = Math.max(0.5, safeFinite(diff && diff.bonusIntervalSec, BONUS_TIMER_INTERVAL_SEC));
  if (gameState.bonusTimer > 0) {
    gameState.bonusTickAccum += dt;
    while (gameState.bonusTickAccum >= intervalSec) {
      gameState.bonusTickAccum -= intervalSec;
      gameState.bonusTimer = Math.max(0, gameState.bonusTimer - BONUS_TIMER_STEP);
      gameState.hudDirty = true;

      if (gameState.bonusTimer <= 0) {
        stageRuntime.timedOutInStage = true;
        triggerTimeoutHit();
        // 残HPで継続する場合は明確な演出付きで 1500 再充填し再起可能にする（クリア時タイムボーナスは無効）
        if (gameState.phase === 'playing') {
          gameState.bonusTimer = BONUS_TIMER_REFILL;
          gameState.bonusTickAccum = 0;
          gameState.hudDirty = true;
          sound.playBonus(0.28);
          spawnParticles(
            player.x,
            Math.max(0.4, player.y + 0.65),
            safeFinite(player.z, Z_LAYERS.PLAYER),
            0x38bdf8,
            12,
            4.6
          );
          enqueueFloatText(
            player.x,
            Math.max(1.05, player.y + 1.05),
            `TIME +${BONUS_TIMER_REFILL}`,
            'sky'
          );
        }
        return;
      }

      // 残りボーナス時間 1000 以下（1000〜100）の控えめ警告音
      if (gameState.bonusTimer <= 1000 && typeof sound.playTimeWarn === 'function') {
        sound.playTimeWarn();
      }
    }
  }
}

/* ============================================================================
 * 2. 25m タル更新（転がり・はしご直下落下横長縦転がり・オイル炉点火・6層 Z 動的回避・パンチ/跳躍/接触）
 * ========================================================================== */

/**
 * 25m ステージのタル更新（逆順走査＋O(1)スワップ削除）
 * @param {number} dt
 * @param {object} stageDef
 * @param {object} diff
 * @param {object} punchBox
 */
function updateBarrels(dt, stageDef, diff, punchBox) {
  if (entities.barrels.length === 0) return;
  const isPower = gameState.powerTimer > 0;
  const speedMul = diff.barrelSpeedMul;
  const dropMul = safeFinite(diff && diff.barrelLadderDropMul, 1.0);

  for (let i = entities.barrels.length - 1; i >= 0; i--) {
    const b = entities.barrels[i];
    if (!b.alive) {
      removeEntityMesh(b.mesh);
      swapRemoveAt(entities.barrels, i);
      continue;
    }

    if (b.dropBounce) {
      b.vy -= 18.0 * dt;
      b.x += b.vx * 0.85 * dt;
      b.y += b.vy * dt;
      if (b.mesh) b.mesh.rotation.z -= (b.vx / 0.36) * dt;

      const fl = stageDef.floors[b.floorIdx];
      const floorY = getFloorY(fl, b.x) + 0.36;
      if (b.y <= floorY) {
        b.y = floorY;
        b.vy = 0;
        b.dropBounce = false;
        sound.playBarrelDrop(b.id);
        spawnParticles(b.x, b.y - 0.3, safeFinite(b.z, Z_LAYERS.HAZARD), b.isIron ? 0x7dd3fc : 0xe2e8f0, 7, 3.0);
      }
    } else if (b.onLadderDrop) {
      b.vy -= 14.5 * dt;
      b.y += b.vy * dt;
      // 横長姿勢（rotation.y = π/2・rotation.x = 0）で丸い胴体がハシゴ横木を縦転がり落下
      if (b.mesh) b.mesh.rotation.z += dt * 10.5;

      const targetFl = stageDef.floors[b.floorIdx - 1];
      if (targetFl) {
        const targetY = getFloorY(targetFl, b.x) + 0.36;
        if (b.y <= targetY) {
          b.y = targetY;
          b.vy = 0;
          b.floorIdx -= 1;
          b.onLadderDrop = false;
          b.lastLadder = null;
          const dir = getFloorSlopeDir(targetFl) || 1;
          b.vx = dir * (b.isIron ? 3.55 : 3.05) * speedMul;
          sound.playBarrelDrop(b.id);
        }
      } else {
        b.alive = false;
      }
    } else if (b.falling) {
      b.vy -= 19.0 * dt;
      b.x += b.vx * 0.32 * dt;
      b.y += b.vy * dt;
      const nextFl = stageDef.floors[b.floorIdx - 1];
      if (nextFl) {
        const ny = getFloorY(nextFl, b.x) + 0.36;
        if (b.y <= ny) {
          b.y = ny;
          b.vy = 0;
          b.floorIdx -= 1;
          b.falling = false;
          b.lastLadder = null;
          const dir = getFloorSlopeDir(nextFl) || 1;
          b.vx = dir * (b.isIron ? 3.6 : 3.15) * speedMul;
        }
      } else if (b.y < -2.0) {
        b.alive = false;
      }
    } else {
      const fl = stageDef.floors[b.floorIdx];
      const slopeDir = getFloorSlopeDir(fl) || 1;
      b.vx = slopeDir * (b.isIron ? 3.6 : 3.1) * speedMul;
      b.x += b.vx * dt;
      b.y = getFloorY(fl, b.x) + 0.36;
      if (b.mesh) b.mesh.rotation.z -= (b.vx / 0.36) * dt;

      // はしご直下落下判定（同一はしご1回のみ・周回倍率＋下階狙い落とし＋昇降中直撃緩和）
      if (b.floorIdx > 0) {
        const ladders = stageDef.ladders;
        for (let l = 0; l < ladders.length; l++) {
          const lad = ladders[l];
          if (lad.toFloor !== b.floorIdx) continue;
          if (Math.abs(b.x - lad.x) < 0.14) {
            if (b.lastLadder !== lad) {
              b.lastLadder = lad;
              let dropChance = (b.isIron ? 0.30 : 0.20) * dropMul;
              if (player.onLadder === lad) {
                dropChance -= 0.10;
              } else if (player.currentFloorIdx < b.floorIdx && Math.abs(player.x - lad.x) < 1.8) {
                dropChance += 0.12;
              }
              dropChance = clamp(dropChance, 0.08, 0.55);
              if (Math.random() < dropChance) {
                b.onLadderDrop = true;
                b.x = lad.x;
                b.vy = -1.6;
                break;
              }
            }
          }
        }
      }

      // 1F 左端のオイル炉へ到達 → タル消滅＆火の玉ボット点火
      if (b.floorIdx === 0 && stageDef.furnaces.length > 0) {
        const furnace = stageDef.furnaces[0];
        if (b.x <= furnace.x + 0.35) {
          b.alive = false;
          spawnParticles(furnace.x, furnace.y + 0.95, Z_LAYERS.FURNACE, 0xf97316, 12, 4.8);
          if (entities.fireballs.length < diff.fireballMax) {
            spawnFireballEntity(0, furnace.x + 0.35, stageDef, diff.fireballSpeedMul);
          }
        }
      }

      // フロア端到達処理
      if (
        b.alive &&
        ((slopeDir > 0 && b.x > fl.xMax - 0.14) || (slopeDir < 0 && b.x < fl.xMin + 0.14))
      ) {
        if (b.floorIdx === 0) {
          b.alive = false;
        } else {
          b.falling = true;
          b.vy = -0.5;
        }
      }
    }

    if (!b.alive) {
      removeEntityMesh(b.mesh);
      swapRemoveAt(entities.barrels, i);
      continue;
    }

    // 6層 Z レーン基準＋同フロア近接時の 2 体・3 重非貫通 Z 回避
    let targetBarrelZ = Z_LAYERS.HAZARD;
    if (b.onLadderDrop) {
      targetBarrelZ = Z_LAYERS.BARREL_LADDER;
    } else if (!b.dropBounce && !b.falling) {
      const nearCrate = hasSameFloorCrateNear(b.floorIdx, b.x, 0.90);
      const nearEnemy = hasSameFloorEnemyNear(b.floorIdx, b.x, 0.92);
      const nearFireball = hasSameFloorFireballNear(b.floorIdx, b.x, 0.88);
      if (nearCrate && nearFireball) {
        targetBarrelZ = 0.66;
      } else if (nearCrate && nearEnemy) {
        targetBarrelZ = 0.59;
      } else if (nearEnemy || nearFireball) {
        targetBarrelZ = 0.38;
      }
    }
    b.z = expLerp(safeFinite(b.z, Z_LAYERS.HAZARD), targetBarrelZ, b.onLadderDrop ? 22 : 18, dt);
    if (b.mesh) {
      b.mesh.position.set(b.x, b.y, b.z);
      // 平たい面が床を向くバグを物理遮断（rotation.x = 0 固定・はしご落下中のみ横長 π/2 へ滑らか転換）
      b.mesh.rotation.x = 0;
      b.mesh.rotation.y = expLerp(b.mesh.rotation.y, b.onLadderDrop ? Math.PI * 0.5 : 0, 24, dt);
    }

    // 1) パンチとの衝突判定
    if (punchBox.active && intersectsPointBox2D(b.x, b.y, punchBox.x, punchBox.y, punchBox.rx, punchBox.ry)) {
      const bz = safeFinite(b.z, Z_LAYERS.HAZARD);
      if (!b.isIron || isPower) {
        const bx = b.x;
        const by = b.y;
        const isIron = b.isIron;
        const basePts = isIron ? SCORE_VALUES.SMASH_IRON_BARREL : SCORE_VALUES.SMASH_WOOD_BARREL;
        const awarded = awardSpawnedEntityScore(
          b,
          basePts,
          isPower,
          bx,
          by,
          isIron ? 'IRON SMASH!' : 'SMASH!',
          isIron ? 'yellow' : 'amber',
          true
        );
        if (awarded > 0 || b.countedForCap) {
          registerPunchHit(bx, by + 0.42);
        }
        removeEntityMesh(b.mesh);
        swapRemoveAt(entities.barrels, i);
        sound.playSmash();
        gameState.hitstopTimer = 0.045;
        gameState.shakeTimer = 0.12;
        spawnParticles(bx, by, bz, isIron ? 0x38bdf8 : 0xd97706, 16, 6.2);
        continue;
      } else {
        sound.playClang();
        spawnParticles(b.x, b.y, bz, 0x7dd3fc, 6, 4.0);
        enqueueFloatText(b.x, b.y + 0.32, 'HARD!', 'sky');
        applySafePunchRecoil(stageDef);
      }
    }

    // 2) ジャンプ飛び越えボーナス（2個目以降は DOUBLE! コンボ加算）
    if (!b.jumpedOver && !player.grounded && !player.onLadder) {
      if (Math.abs(player.x - b.x) < 0.56 && player.y > b.y + 0.24 && player.y < b.y + 1.95) {
        b.jumpedOver = true;
        const basePts = b.isIron ? SCORE_VALUES.JUMP_IRON_BARREL : SCORE_VALUES.JUMP_WOOD_BARREL;
        const awarded = awardJumpOverScore(b, basePts, isPower, player.y + 0.32);
        if (awarded > 0) sound.playBonus();
      }
    }

    // 3) プレイヤー本体との接触判定
    const dx = Math.abs(player.x - b.x);
    const dy = Math.abs((player.y + 0.45) - b.y);
    if (dx < 0.52 && dy < 0.52) {
      if (isPower) {
        const bx = b.x;
        const by = b.y;
        const bz = safeFinite(b.z, Z_LAYERS.HAZARD);
        const basePts = b.isIron ? SCORE_VALUES.SMASH_IRON_BARREL : SCORE_VALUES.SMASH_WOOD_BARREL;
        awardSpawnedEntityScore(b, basePts, isPower, bx, by, 'POWER!', 'yellow', true);
        removeEntityMesh(b.mesh);
        swapRemoveAt(entities.barrels, i);
        sound.playSmash();
        spawnParticles(bx, by, bz, 0xfacc15, 14, 6.0);
        continue;
      } else {
        hurtPlayer(player.x < b.x ? -1 : 1);
        if (gameState.phase !== 'playing') return;
      }
    }
  }
}

/* ============================================================================
 * 3. 50m 反転コンベア ＆ エネルギー缶／高圧缶更新（6層 Z 動的回避対応）
 * ========================================================================== */

/**
 * 50m 反転コンベアの方向切替・警告音およびエネルギー缶／高圧缶のスポーン・移動・接触を更新
 * @param {number} dt
 * @param {object} stageDef
 * @param {object} diff
 * @param {object} punchBox
 * @param {boolean} inReadyGrace 開始直後 0.65s 初手猶予中か
 */
function updateConveyorsAndCans(dt, stageDef, diff, punchBox, inReadyGrace) {
  // 1) コンベア反転タイマー＆警告音
  const conveyors = stageRuntime.conveyorStates;
  for (let i = 0; i < conveyors.length; i++) {
    const cs = conveyors[i];
    cs.timer -= dt;
    const enteringWarn = !cs.isWarning && cs.timer <= cs.warnSec;
    cs.isWarning = cs.timer <= cs.warnSec;

    if (enteringWarn) {
      sound.playConveyorWarn();
    }

    if (cs.timer <= 0) {
      cs.dir *= -1;
      cs.timer = cs.reverseInterval;
      cs.isWarning = false;
    }
  }

  // 2) エネルギー缶スポーナー（開始直後 0.65s 初手猶予中は待機・周回別間隔倍率 canIntervalMul へ一本化・高圧缶混入）
  if (!inReadyGrace) {
    const canIntervalMul = Math.max(0.5, safeFinite(diff && diff.canIntervalMul, 1.0));
    const highVoltRatio = clamp(safeFinite(diff && diff.highVoltCanRatio, 0), 0, 0.8);
    const spawners = stageRuntime.canSpawnTimers;
    for (let i = 0; i < spawners.length; i++) {
      const sp = spawners[i];
      sp.timer -= dt;
      if (sp.timer <= 0) {
        sp.timer = Math.max(1.8, sp.interval * canIntervalMul);
        if (entities.cans.length < 7) {
          let dir = 1;
          for (let c = 0; c < conveyors.length; c++) {
            if (conveyors[c].floorIdx === sp.floorIdx) {
              dir = conveyors[c].dir;
              break;
            }
          }
          const fl = stageDef.floors[sp.floorIdx];
          if (fl) {
            const spawnX = dir > 0 ? fl.xMin + 0.42 : fl.xMax - 0.42;
            const isHighVolt = Math.random() < highVoltRatio;
            spawnEnergyCanEntity(sp.floorIdx, spawnX, dir, sp.speed, stageDef, isHighVolt);
          }
        }
      }
    }
  }

  // 3) エネルギー缶移動・オイル炉点火・判定
  if (entities.cans.length === 0) return;
  const isPower = gameState.powerTimer > 0;

  for (let i = entities.cans.length - 1; i >= 0; i--) {
    const can = entities.cans[i];
    if (!can.alive) {
      removeEntityMesh(can.mesh);
      swapRemoveAt(entities.cans, i);
      continue;
    }

    if (can.falling) {
      can.vy -= 18.0 * dt;
      can.y += can.vy * dt;
      const lowerFl = stageDef.floors[can.floorIdx - 1];
      if (lowerFl) {
        const ly = getFloorY(lowerFl, can.x);
        if (can.y <= ly) {
          can.y = ly;
          can.vy = 0;
          can.floorIdx -= 1;
          can.falling = false;
          // 3F(中央炉フロア)へ降りた缶は中央オイル炉方向へ滑らせる
          if (can.floorIdx === 2) {
            can.dir = can.x >= 0 ? -1 : 1;
          }
        }
      } else if (can.y < -1.5) {
        can.alive = false;
      }
    } else {
      const fl = stageDef.floors[can.floorIdx];
      let moveVx = can.dir * can.speed;
      for (let c = 0; c < conveyors.length; c++) {
        if (conveyors[c].floorIdx === can.floorIdx) {
          can.dir = conveyors[c].dir;
          moveVx = conveyors[c].dir * Math.max(can.speed, conveyors[c].speed);
          break;
        }
      }

      can.x += moveVx * dt;
      can.y = getFloorY(fl, can.x);

      // 3F 中央オイル炉到達 → 消滅＋火の玉ボット点火
      if (stageDef.furnaces.length > 0) {
        for (let f = 0; f < stageDef.furnaces.length; f++) {
          const fn = stageDef.furnaces[f];
          if (can.floorIdx === fn.floorIdx && Math.abs(can.x - fn.x) < 0.45) {
            can.alive = false;
            spawnParticles(fn.x, fn.y + 0.95, Z_LAYERS.FURNACE, 0xf97316, 12, 4.6);
            if (entities.fireballs.length < diff.fireballMax) {
              spawnFireballEntity(fn.floorIdx, fn.x + (Math.random() < 0.5 ? -0.5 : 0.5), stageDef, diff.fireballSpeedMul);
            }
            break;
          }
        }
      }

      if (can.alive && (can.x < fl.xMin + 0.16 || can.x > fl.xMax - 0.16)) {
        if (can.floorIdx > 0) {
          can.x = clamp(can.x, fl.xMin + 0.25, fl.xMax - 0.25);
          can.falling = true;
          can.vy = -0.6;
        } else {
          can.alive = false;
        }
      }
    }

    if (!can.alive) {
      removeEntityMesh(can.mesh);
      swapRemoveAt(entities.cans, i);
      continue;
    }

    // 6層 Z レーン基準＋同フロア近接時の 2 体・3 重非貫通 Z 回避（50m 1F/3F 木箱×敵×缶対応）
    let targetCanZ = Z_LAYERS.HAZARD;
    if (!can.falling) {
      const nearCrate = hasSameFloorCrateNear(can.floorIdx, can.x, 0.85);
      const nearEnemy = hasSameFloorEnemyNear(can.floorIdx, can.x, 0.85);
      const nearFireball = hasSameFloorFireballNear(can.floorIdx, can.x, 0.82);
      if (nearCrate && (nearEnemy || nearFireball)) {
        targetCanZ = 0.61;
      } else if (nearEnemy || nearFireball) {
        targetCanZ = 0.38;
      }
    }
    can.z = expLerp(safeFinite(can.z, Z_LAYERS.HAZARD), targetCanZ, 18, dt);

    if (can.mesh) {
      can.mesh.position.set(can.x, can.y, can.z);
      can.mesh.rotation.y += dt * 3.0;
    }

    // パンチ判定（通常缶は破壊、高圧缶は通常パンチ弾かれ・ハイパー中のみ粉砕可能）
    if (punchBox.active && intersectsPointBox2D(can.x, can.y + 0.34, punchBox.x, punchBox.y, punchBox.rx, punchBox.ry)) {
      const cx = can.x;
      const cy = can.y;
      const cz = safeFinite(can.z, Z_LAYERS.HAZARD);
      const isHV = Boolean(can.isHighVolt);
      if (!isHV || isPower) {
        const basePts = isHV ? SCORE_VALUES.SMASH_HIGH_VOLT_CAN : SCORE_VALUES.SMASH_CAN;
        const awarded = awardSpawnedEntityScore(
          can,
          basePts,
          isPower,
          cx,
          cy + 0.35,
          isHV ? 'VOLT SMASH!' : 'SMASH!',
          isHV ? 'yellow' : 'amber',
          true
        );
        if (awarded > 0 || can.countedForCap) {
          registerPunchHit(cx, cy + 0.75);
        }
        removeEntityMesh(can.mesh);
        swapRemoveAt(entities.cans, i);
        sound.playSmash();
        gameState.hitstopTimer = 0.04;
        gameState.shakeTimer = 0.10;
        spawnParticles(cx, cy + 0.35, cz, isHV ? 0xe879f9 : 0xf97316, 14, 5.8);
        continue;
      } else {
        sound.playClang();
        spawnParticles(cx, cy + 0.35, cz, 0xe879f9, 6, 4.0);
        enqueueFloatText(cx, cy + 0.55, 'HARD!', 'rose');
        applySafePunchRecoil(stageDef);
      }
    }

    // ジャンプ飛び越えボーナス（2個目以降は DOUBLE! コンボ加算）
    if (!can.jumpedOver && !player.grounded && !player.onLadder) {
      if (Math.abs(player.x - can.x) < 0.54 && player.y > can.y + 0.38 && player.y < can.y + 2.0) {
        can.jumpedOver = true;
        const basePts = can.isHighVolt ? SCORE_VALUES.JUMP_HIGH_VOLT_CAN : SCORE_VALUES.JUMP_CAN;
        const awarded = awardJumpOverScore(can, basePts, isPower, player.y + 0.32);
        if (awarded > 0) sound.playBonus();
      }
    }

    // プレイヤー接触判定
    if (Math.abs(player.x - can.x) < 0.50 && Math.abs((player.y + 0.42) - (can.y + 0.34)) < 0.50) {
      if (isPower) {
        const cx = can.x;
        const cy = can.y;
        const cz = safeFinite(can.z, Z_LAYERS.HAZARD);
        const basePts = can.isHighVolt ? SCORE_VALUES.SMASH_HIGH_VOLT_CAN : SCORE_VALUES.SMASH_CAN;
        awardSpawnedEntityScore(can, basePts, isPower, cx, cy + 0.35, 'POWER!', 'yellow', true);
        removeEntityMesh(can.mesh);
        swapRemoveAt(entities.cans, i);
        sound.playSmash();
        spawnParticles(cx, cy + 0.35, cz, 0xfacc15, 14, 5.8);
        continue;
      } else {
        hurtPlayer(player.x < can.x ? -1 : 1);
        if (gameState.phase !== 'playing') return;
      }
    }
  }
}

/* ============================================================================
 * 4. 75m バウンドジャッキ更新（放物線跳躍・右端落下・6層 Z 維持・飛び越え・ハイパー粉砕）
 * ========================================================================== */

/**
 * 75m 5F 回廊を跳ね飛ぶバウンドジャッキを更新
 * @param {number} dt
 * @param {object} stageDef
 * @param {object} punchBox
 */
function updateJacks(dt, stageDef, punchBox) {
  if (entities.jacks.length === 0) return;
  const spawner = stageDef.jackSpawner;
  const fl = spawner ? stageDef.floors[spawner.floorIdx] : null;
  const isPower = gameState.powerTimer > 0;

  for (let i = entities.jacks.length - 1; i >= 0; i--) {
    const jk = entities.jacks[i];
    if (!jk.alive) {
      removeEntityMesh(jk.mesh);
      swapRemoveAt(entities.jacks, i);
      continue;
    }

    if (!jk._soundId) {
      nextJackSoundId += 1;
      jk._soundId = `jk_${nextJackSoundId}`;
    }

    if (jk.dropping) {
      jk.vy -= 21.0 * dt;
      jk.y += jk.vy * dt;
      if (jk.y < -1.8) {
        removeEntityMesh(jk.mesh);
        swapRemoveAt(entities.jacks, i);
        continue;
      }
    } else {
      jk.vy -= 13.5 * dt;
      jk.x += jk.vx * dt;
      jk.y += jk.vy * dt;

      if (fl) {
        const floorY = getFloorY(fl, jk.x);
        if (jk.y <= floorY && jk.vy < 0) {
          jk.y = floorY;
          jk.vy = spawner ? spawner.bounceVy : 6.6;
          if (typeof sound.playJackBounce === 'function') {
            sound.playJackBounce(jk._soundId);
          } else {
            sound.playBarrelDrop(jk._soundId);
          }
        }
      }

      if (spawner && jk.x >= spawner.dropEdgeX) {
        jk.dropping = true;
        jk.vx = 0;
        jk.vy = -2.2;
        if (typeof sound.playJackDrop === 'function') {
          sound.playJackDrop();
        }
      }
    }

    jk.z = safeFinite(jk.z, Z_LAYERS.HAZARD);
    if (jk.mesh) {
      jk.mesh.position.set(jk.x, jk.y, jk.z);
      // 跳躍速度に応じたバネ伸縮アニメーション
      const stretchY = clamp(1.0 + jk.vy * 0.045, 0.72, 1.32);
      jk.mesh.scale.set(1 / Math.sqrt(stretchY), stretchY, 1 / Math.sqrt(stretchY));
    }

    // パンチ判定（通常は弾かれ、ハイパー電池中なら粉砕可能）
    if (punchBox.active && intersectsPointBox2D(jk.x, jk.y + 0.36, punchBox.x, punchBox.y, punchBox.rx, punchBox.ry)) {
      const jz = safeFinite(jk.z, Z_LAYERS.HAZARD);
      if (isPower) {
        const jx = jk.x;
        const jy = jk.y;
        const awarded = awardSpawnedEntityScore(jk, SCORE_VALUES.SMASH_JACK, isPower, jx, jy + 0.35, 'JACK SMASH!', 'yellow', true);
        if (awarded > 0 || jk.countedForCap) {
          registerPunchHit(jx, jy + 0.75);
        }
        removeEntityMesh(jk.mesh);
        swapRemoveAt(entities.jacks, i);
        sound.playSmash();
        gameState.hitstopTimer = 0.045;
        gameState.shakeTimer = 0.12;
        spawnParticles(jx, jy + 0.35, jz, 0xfde047, 16, 6.2);
        continue;
      } else {
        sound.playClang();
        spawnParticles(jk.x, jk.y + 0.35, jz, 0xf43f5e, 6, 4.0);
        enqueueFloatText(jk.x, jk.y + 0.55, 'HARD!', 'rose');
        applySafePunchRecoil(stageDef);
      }
    }

    // ジャンプ飛び越えボーナス（2個目以降は DOUBLE! コンボ加算）
    if (!jk.jumpedOver && !player.grounded && !player.onLadder) {
      if (Math.abs(player.x - jk.x) < 0.62 && player.y > jk.y + 0.38 && player.y < jk.y + 2.2) {
        jk.jumpedOver = true;
        const awarded = awardJumpOverScore(jk, SCORE_VALUES.JUMP_JACK, isPower, player.y + 0.35);
        if (awarded > 0) sound.playBonus();
      }
    }

    // プレイヤー接触判定（0.42×0.42 へ緩和）
    if (Math.abs(player.x - jk.x) < 0.42 && Math.abs((player.y + 0.45) - (jk.y + 0.36)) < 0.42) {
      if (isPower) {
        const jx = jk.x;
        const jy = jk.y;
        const jz = safeFinite(jk.z, Z_LAYERS.HAZARD);
        awardSpawnedEntityScore(jk, SCORE_VALUES.SMASH_JACK, isPower, jx, jy + 0.35, 'POWER!', 'yellow', true);
        removeEntityMesh(jk.mesh);
        swapRemoveAt(entities.jacks, i);
        sound.playSmash();
        spawnParticles(jx, jy + 0.35, jz, 0xfacc15, 16, 6.0);
        continue;
      } else {
        hurtPlayer(player.x < jk.x ? -1 : 1);
        if (gameState.phase !== 'playing') return;
      }
    }
  }
}

/* ============================================================================
 * 5. 巡回敵（walker）＆ トゲ敵（spiky）更新（2発撃破・ひるみ震え・6層 Z 動的回避対応）
 * ========================================================================== */

/**
 * ステージ配置の巡回敵・トゲ敵を更新（100m 杭穴手前・穴内脱出・オイル炉手前での自動反転＋トゲ敵2発撃破＋動的 Z 回避付き）
 * @param {number} dt
 * @param {object} stageDef
 * @param {object} diff
 * @param {object} punchBox
 */
function updateEnemies(dt, stageDef, diff, punchBox) {
  if (entities.enemies.length === 0) return;
  const isPower = gameState.powerTimer > 0;
  const speedScale = Math.max(0.5, safeFinite(diff && diff.enemySpeedMul, 1.0));
  const t = gameState.simTimeSec;

  for (let i = entities.enemies.length - 1; i >= 0; i--) {
    const en = entities.enemies[i];
    if (!en.alive) {
      removeEntityMesh(en.mesh);
      swapRemoveAt(entities.enemies, i);
      continue;
    }

    const fl = stageDef.floors[en.floorIdx];
    if (!fl) continue;

    let minPatrolX = fl.xMin + 0.55;
    const maxPatrolX = fl.xMax - 0.55;
    if (stageDef.boss && stageDef.boss.floorIdx === en.floorIdx && typeof stageDef.boss.hurtMinX === 'number') {
      minPatrolX = Math.max(minPatrolX, stageDef.boss.hurtMinX + 0.45);
    }

    // トゲ敵 1 発目被弾後のひるみタイマー減算（ひるみ中は巡回移動停止）
    if (en.stunTimer > 0) {
      en.stunTimer = Math.max(0, safeFinite(en.stunTimer, 0) - dt);
    } else {
      // 100m 杭穴開通瞬間に穴の真上に居た場合は近い外側へ自然脱出させて高速反転固着を根絶
      const trappedHole = findPulledRivetHoleAt(en.floorIdx, en.x);
      if (trappedHole) {
        const escapeDir = en.x >= trappedHole.x ? 1 : -1;
        en.dir = escapeDir;
        en.x = clamp(en.x + escapeDir * en.speed * speedScale * dt, minPatrolX, maxPatrolX);
      } else {
        const nextX = en.x + en.dir * en.speed * speedScale * dt;

        // 50m 3F / 25m 1F 等の同フロアにあるオイル炉中心から 0.72u 手前で自動反転
        let hitFurnace = false;
        if (stageDef.furnaces && stageDef.furnaces.length > 0) {
          for (let f = 0; f < stageDef.furnaces.length; f++) {
            const fn = stageDef.furnaces[f];
            if (fn.floorIdx !== en.floorIdx) continue;
            if (Math.abs(nextX - fn.x) < 0.72 && (fn.x - en.x) * en.dir >= 0) {
              hitFurnace = true;
              break;
            }
          }
        }

        // 端・オイル炉手前・100m の抜かれた杭穴手前で反転
        const hitRivetHole = isPointOverPulledRivetHole(en.floorIdx, nextX + en.dir * 0.28, entities.rivets);
        if (hitRivetHole || hitFurnace) {
          en.dir *= -1;
        } else if (nextX >= maxPatrolX) {
          en.x = maxPatrolX;
          en.dir = -1;
        } else if (nextX <= minPatrolX) {
          en.x = minPatrolX;
          en.dir = 1;
        } else {
          en.x = nextX;
        }
      }
    }

    en.y = getFloorY(fl, en.x);

    // 6層 Z レーン基準＋同フロア近接時の 2 体・3 重非貫通 Z 回避
    let targetEnemyZ = Z_LAYERS.ENEMY;
    if (hasSameFloorCrateNear(en.floorIdx, en.x, 0.92)) {
      targetEnemyZ = 0.00;
    } else if (hasSameFloorFireballNear(en.floorIdx, en.x, 0.90)) {
      targetEnemyZ = -0.28;
    } else if (hasSameFloorCanNear(en.floorIdx, en.x, 0.85)) {
      targetEnemyZ = -0.26;
    } else if (hasSameFloorBarrelNear(en.floorIdx, en.x, 0.92)) {
      targetEnemyZ = -0.22;
    }
    en.z = expLerp(safeFinite(en.z, Z_LAYERS.ENEMY), targetEnemyZ, 18, dt);

    if (en.mesh) {
      const jitterX = en.stunTimer > 0 ? Math.sin(t * 72.0 + i) * 0.055 : 0;
      const bobY = en.stunTimer > 0 ? 0.03 : Math.abs(Math.sin(t * 8.0 + i)) * 0.08;
      en.mesh.position.set(en.x + jitterX, en.y + bobY, en.z);
      en.mesh.rotation.y = en.dir > 0 ? 0.4 : -0.4;
    }

    // 1) パンチ撃破（トゲ敵は通常パンチ 2 発撃破・ハイパー中または残 HP 1 は即 KO）
    if (punchBox.active && intersectsPointBox2D(en.x, en.y + 0.45, punchBox.x, punchBox.y, punchBox.rx, punchBox.ry)) {
      const isSpiky = en.type === 'spiky';
      const curSeq = stageRuntime.punchSeq;
      const curHp = safeFinite(en.hp, isSpiky ? 2 : 1);

      if (isSpiky && en.lastHitPunchSeq === curSeq) {
        // 1 パンチ 1 ヒット保証：同一振り内の多重ヒットを遮断
      } else if (isSpiky && !isPower && curHp > 1) {
        // トゲ敵 1 発目：CRACK!＋共有ダメージマテリアル切替＋0.45s ひるみ＋安全 4 刻み押し出し＋背後安全小反動
        en.hp = curHp - 1;
        en.lastHitPunchSeq = curSeq;
        en.stunTimer = 0.45;

        if (en.mesh) {
          const bodyMesh = en.mesh.getObjectByName('enemy-body');
          if (bodyMesh) {
            bodyMesh.material = getSpikyDamagedMaterial();
          }
        }

        // 4 刻みの安全押し出し（最大 0.48u：端・ボス境界・オイル炉・杭穴の手前で安全停止）
        const pushDir = player.facing >= 0 ? 1 : -1;
        for (let step = 0; step < 4; step++) {
          const candX = en.x + pushDir * 0.12;
          if (candX < minPatrolX || candX > maxPatrolX) break;
          if (isPointOverPulledRivetHole(en.floorIdx, candX + pushDir * 0.28, entities.rivets)) break;
          let nearFurnace = false;
          if (stageDef.furnaces && stageDef.furnaces.length > 0) {
            for (let f = 0; f < stageDef.furnaces.length; f++) {
              const fn = stageDef.furnaces[f];
              if (fn.floorIdx === en.floorIdx && Math.abs(candX - fn.x) < 0.72) {
                nearFurnace = true;
                break;
              }
            }
          }
          if (nearFurnace) break;
          en.x = candX;
        }
        en.y = getFloorY(fl, en.x);
        if (en.mesh) {
          en.mesh.position.set(en.x, en.y + 0.03, en.z);
        }

        // プレイヤー側への背後安全小反動（端・杭穴・炉・リフト時はさらに抑制）
        const recoilDir = player.facing >= 0 ? -1 : 1;
        player.vx = recoilDir * (isBackProbeUnsafe(stageDef, recoilDir) ? 0.35 : 1.2);

        const ez = safeFinite(en.z, Z_LAYERS.ENEMY);
        sound.playClang();
        gameState.hitstopTimer = 0.035;
        gameState.shakeTimer = 0.09;
        spawnParticles(en.x, en.y + 0.45, ez, 0xfb7185, 10, 4.8);
        enqueueFloatText(en.x, en.y + 0.55, 'CRACK!', 'rose');
      } else {
        const ex = en.x;
        const ey = en.y;
        const ez = safeFinite(en.z, Z_LAYERS.ENEMY);
        removeEntityMesh(en.mesh);
        swapRemoveAt(entities.enemies, i);
        sound.playSmash();
        gameState.hitstopTimer = 0.05;
        gameState.shakeTimer = 0.14;
        spawnParticles(ex, ey + 0.4, ez, isSpiky ? 0xc084fc : 0x34d399, 18, 6.5);
        const pts = isSpiky ? SCORE_VALUES.KO_SPIKY : SCORE_VALUES.KO_WALKER;
        addScore(pts, ex, ey + 0.35, `KO! +${pts}`, 'amber');
        registerPunchHit(ex, ey + 0.75);
        continue;
      }
    }

    // 2) プレイヤー接触・踏みつけ判定
    const dx = Math.abs(player.x - en.x);
    const dy = (player.y + 0.35) - (en.y + 0.40);
    if (dx < 0.60 && Math.abs(dy) < 0.56) {
      const isStomp = player.vy < -0.5 && player.y > en.y + 0.30;
      const ez = safeFinite(en.z, Z_LAYERS.ENEMY);
      if (isPower) {
        const ex = en.x;
        const ey = en.y;
        const pts = en.type === 'spiky' ? SCORE_VALUES.KO_SPIKY : SCORE_VALUES.KO_WALKER;
        removeEntityMesh(en.mesh);
        swapRemoveAt(entities.enemies, i);
        sound.playSmash();
        spawnParticles(ex, ey + 0.4, ez, 0xfacc15, 16, 6.0);
        addScore(pts, ex, ey + 0.35, `POWER KO! +${pts}`, 'yellow');
        continue;
      } else if (isStomp && en.type === 'walker') {
        const ex = en.x;
        const ey = en.y;
        removeEntityMesh(en.mesh);
        swapRemoveAt(entities.enemies, i);
        player.vy = PLAYER_STOMP_VY;
        player.wasFalling = false;
        player.fallStartY = player.y;
        sound.playStomp();
        gameState.hitstopTimer = 0.04;
        spawnParticles(ex, ey + 0.3, ez, 0x34d399, 14, 5.5);
        addScore(SCORE_VALUES.STOMP_WALKER, ex, ey + 0.5, `STOMP! +${SCORE_VALUES.STOMP_WALKER}`, 'emerald');
        continue;
      } else if (en.type === 'spiky' && en.stunTimer > 0) {
        // トゲ敵 1 発目ひるみ中（0.45s 全体）の接触猶予
      } else {
        if (isStomp && en.type === 'spiky' && player.invulnTimer <= 0) {
          sound.playClang();
          spawnParticles(en.x, en.y + 0.65, ez, 0xc084fc, 10, 4.4);
          hurtPlayer(player.x < en.x ? -1 : 1, { label: 'SPIKY!' });
        } else {
          hurtPlayer(player.x < en.x ? -1 : 1);
        }
        if (gameState.phase !== 'playing') return;
      }
    }
  }
}

/* ============================================================================
 * 6. 火の玉ボット（Fireball）追跡 AI 更新（ステージ別上限/階数制限・周回追跡率・6層 Z 動的回避）
 * ========================================================================== */

/**
 * 全4ステージ共通の火の玉ボット（おじゃま虫）補充＆追跡AIを更新
 * @param {number} dt
 * @param {object} stageDef
 * @param {object} diff
 * @param {object} punchBox
 * @param {boolean} inReadyGrace 開始直後 0.65s 初手猶予中か
 */
function updateFireballs(dt, stageDef, diff, punchBox, inReadyGrace) {
  // 定期補充（開始直後 0.65s 初手猶予中は待機・ステージ別上限 maxCountL1 / maxCountCap 対応）
  const fbCfg = stageDef.fireballConfig;
  let maxFireballs = diff.fireballMax;
  if (fbCfg) {
    if (gameState.loop <= 1 && typeof fbCfg.maxCountL1 === 'number') {
      maxFireballs = Math.min(maxFireballs, fbCfg.maxCountL1);
    }
    if (typeof fbCfg.maxCountCap === 'number') {
      maxFireballs = Math.min(maxFireballs, fbCfg.maxCountCap);
    }
  }

  if (
    !inReadyGrace &&
    fbCfg &&
    !fbCfg.spawnFromFurnace &&
    Array.isArray(fbCfg.spawnPositions) &&
    fbCfg.spawnPositions.length > 0 &&
    entities.fireballs.length < maxFireballs
  ) {
    stageRuntime.fireballSpawnTimer -= dt;
    if (stageRuntime.fireballSpawnTimer <= 0) {
      stageRuntime.fireballSpawnTimer = Math.max(4.5, 8.5 - gameState.loop * 0.7);
      const pos = fbCfg.spawnPositions[entities.fireballs.length % fbCfg.spawnPositions.length];
      // プレイヤーの目の前への理不尽出現を回避（安全距離 3.2 ユニット）
      const fl = stageDef.floors[pos.floorIdx];
      const py = fl ? getFloorY(fl, pos.x) : 0;
      if (Math.hypot(player.x - pos.x, player.y - py) > 3.2) {
        spawnFireballEntity(pos.floorIdx, pos.x, stageDef, diff.fireballSpeedMul);
        spawnParticles(pos.x, py + 0.4, Z_LAYERS.FIREBALL, 0xf97316, 10, 4.2);
      }
    }
  }

  if (entities.fireballs.length === 0) return;
  const isPower = gameState.powerTimer > 0;
  const simTimeSec = gameState.simTimeSec;
  const goalFloorIdx = stageDef.heroine ? stageDef.heroine.floorIdx : -1;
  const maxFbFloor = (fbCfg && typeof fbCfg.maxFloorIdx === 'number') ? fbCfg.maxFloorIdx : Infinity;
  const chaseProb = clamp(safeFinite(diff && diff.fireballChaseProb, 0.50), 0.15, 0.85);

  for (let i = entities.fireballs.length - 1; i >= 0; i--) {
    const fb = entities.fireballs[i];
    if (!fb.alive) {
      removeEntityMesh(fb.mesh);
      swapRemoveAt(entities.fireballs, i);
      continue;
    }

    if (fb.ladderCooldown > 0) {
      fb.ladderCooldown = Math.max(0, fb.ladderCooldown - dt);
    }

    if (fb.onLadder) {
      const lad = fb.onLadder;
      const topConnected = isLadderConnectedToTop(lad, simTimeSec);
      fb.x = expLerp(fb.x, lad.x, 12, dt);
      fb.y += fb.climbDir * (fb.speed * 0.92) * dt;

      if (lad.retractable && !topConnected && fb.climbDir > 0) {
        const curTop = getLadderCurrentTopY(lad, simTimeSec);
        if (fb.y >= curTop - 0.25) {
          fb.climbDir = -1;
        }
      }

      if (fb.climbDir > 0 && fb.y >= lad.yTop) {
        fb.y = lad.yTop;
        fb.floorIdx = lad.toFloor;
        fb.onLadder = null;
        fb.ladderCooldown = 2.0;
        fb.dir = player.x >= fb.x ? 1 : -1;
      } else if (fb.climbDir < 0 && fb.y <= lad.yBottom) {
        fb.y = lad.yBottom;
        fb.floorIdx = lad.fromFloor;
        fb.onLadder = null;
        fb.ladderCooldown = 2.0;
        fb.dir = player.x >= fb.x ? 1 : -1;
      }
    } else {
      const fl = stageDef.floors[fb.floorIdx];
      if (!fl) {
        fb.alive = false;
        removeEntityMesh(fb.mesh);
        swapRemoveAt(entities.fireballs, i);
        continue;
      }

      let minX = fl.xMin + 0.42;
      const maxX = fl.xMax - 0.42;
      if (stageDef.boss && stageDef.boss.floorIdx === fb.floorIdx && typeof stageDef.boss.hurtMinX === 'number') {
        minX = Math.max(minX, stageDef.boss.hurtMinX + 0.35);
      }

      // 100m 杭穴開通瞬間に穴の真上に居た場合は近い外側へ自然脱出させて高速反転固着を根絶
      const trappedHole = findPulledRivetHoleAt(fb.floorIdx, fb.x);
      if (trappedHole) {
        const escapeDir = fb.x >= trappedHole.x ? 1 : -1;
        fb.dir = escapeDir;
        fb.x = clamp(fb.x + escapeDir * fb.speed * dt, minX, maxX);
      } else {
        const nextX = fb.x + fb.dir * fb.speed * dt;
        // 100m 抜かれた杭穴は火の玉も越えられない（戦略的隔離が可能）
        const blockedByHole = isPointOverPulledRivetHole(fb.floorIdx, nextX + fb.dir * 0.26, entities.rivets);
        const blockedBySolid = !isSolidFloorAt(fl, nextX, entities.rivets, stageRuntime.isCollapsed, -0.20);

        if (blockedByHole || blockedBySolid) {
          fb.dir *= -1;
        } else if (nextX >= maxX) {
          fb.x = maxX;
          fb.dir = -1;
        } else if (nextX <= minX) {
          fb.x = minX;
          fb.dir = 1;
        } else {
          fb.x = nextX;
        }
      }
      fb.y = getFloorY(fl, fb.x);

      // ゴールバルコニー最上階およびステージ別 maxFloorIdx 超過階へは登らないようにしつつ、周回別追跡率でプレイヤー階へ向かうはしごを選択
      if (fb.ladderCooldown <= 0) {
        const ladders = stageDef.ladders;
        for (let l = 0; l < ladders.length; l++) {
          const lad = ladders[l];
          if (Math.abs(fb.x - lad.x) >= 0.12) continue;

          // 上へ登る判定
          if (
            lad.fromFloor === fb.floorIdx &&
            lad.toFloor !== goalFloorIdx &&
            lad.toFloor <= maxFbFloor &&
            isLadderConnectedToTop(lad, simTimeSec)
          ) {
            const wantUp = player.y > fb.y + 0.8 ? chaseProb : 0.14;
            if (Math.random() < wantUp) {
              fb.onLadder = lad;
              fb.climbDir = 1;
              fb.x = lad.x;
              break;
            } else {
              fb.ladderCooldown = 0.65;
            }
          }
          // 下へ降りる判定
          else if (lad.toFloor === fb.floorIdx && isLadderConnectedToTop(lad, simTimeSec)) {
            const wantDown = player.y < fb.y - 0.8 ? chaseProb : 0.12;
            if (Math.random() < wantDown) {
              fb.onLadder = lad;
              fb.climbDir = -1;
              fb.x = lad.x;
              break;
            } else {
              fb.ladderCooldown = 0.65;
            }
          }
        }
      }
    }

    // 6層 Z レーン基準＋同フロア近接時の 2 体・3 重非貫通 Z 回避
    let targetFbZ = Z_LAYERS.FIREBALL;
    if (fb.onLadder) {
      targetFbZ = Z_LAYERS.FIREBALL_LADDER;
    } else {
      const nearCrate = hasSameFloorCrateNear(fb.floorIdx, fb.x, 0.88);
      const nearHazard =
        hasSameFloorBarrelNear(fb.floorIdx, fb.x, 0.88) ||
        hasSameFloorCanNear(fb.floorIdx, fb.x, 0.82);
      const nearEnemy = hasSameFloorEnemyNear(fb.floorIdx, fb.x, 0.90);
      if (nearHazard && nearCrate) {
        targetFbZ = 0.02;
      } else if (nearHazard) {
        targetFbZ = -0.28;
      } else if (nearEnemy) {
        targetFbZ = 0.38;
      }
    }
    fb.z = expLerp(safeFinite(fb.z, Z_LAYERS.FIREBALL), targetFbZ, fb.onLadder ? 22 : 18, dt);

    if (fb.mesh) {
      const phaseSeed = i * 1.73;
      const bob = Math.abs(Math.sin(simTimeSec * 9.5 + i * 1.3)) * 0.12;
      fb.mesh.position.set(fb.x, fb.y + bob, fb.z);
      fb.mesh.rotation.y = fb.dir > 0 ? 0.35 : -0.35;

      // 炎サブパーツ参照を初回のみキャッシュ（毎フレームのツリー探索ゼロ）
      if (!fb._flameRefs) {
        fb._flameRefs = {
          main: fb.mesh.getObjectByName('fireball-flame-main'),
          t0: fb.mesh.getObjectByName('fireball-tongue-0'),
          t1: fb.mesh.getObjectByName('fireball-tongue-1'),
          t2: fb.mesh.getObjectByName('fireball-tongue-2')
        };
      }

      // メイン炎の穂先：複数周波数合成による非周期メラメラ伸縮（体積保存）＋進行方向への後ろなびき
      const mainFlame = fb._flameRefs.main;
      if (mainFlame) {
        const flicker =
          Math.sin(simTimeSec * 15.2 + phaseSeed) * 0.14 +
          Math.sin(simTimeSec * 23.7 + phaseSeed * 1.9) * 0.09;
        const sy = clamp(1.05 + flicker, 0.82, 1.28);
        const sxz = 1 / Math.sqrt(sy);
        mainFlame.scale.set(sxz, sy, sxz);

        const trailTiltZ = fb.onLadder ? 0 : (fb.dir > 0 ? 0.18 : -0.18);
        const swayZ = Math.sin(simTimeSec * 13.4 + phaseSeed * 0.8) * 0.10;
        const swayX = Math.cos(simTimeSec * 11.1 + phaseSeed) * 0.07;
        mainFlame.rotation.set(swayX, 0, trailTiltZ + swayZ);
      }

      // 3枚のサブ炎舌：位相をずらしてチロチロ交互伸縮＆スイング
      const t0 = fb._flameRefs.t0;
      if (t0) {
        const sy0 = clamp(0.98 + Math.sin(simTimeSec * 18.6 + phaseSeed) * 0.22 + Math.cos(simTimeSec * 27.3 + phaseSeed) * 0.08, 0.72, 1.32);
        t0.scale.set(1 / Math.sqrt(sy0), sy0, 1 / Math.sqrt(sy0));
        t0.rotation.z = 0.32 + Math.sin(simTimeSec * 16.2 + phaseSeed) * 0.16;
      }

      const t1 = fb._flameRefs.t1;
      if (t1) {
        const sy1 = clamp(0.98 + Math.sin(simTimeSec * 19.4 + phaseSeed + 2.1) * 0.22 + Math.cos(simTimeSec * 25.9 + phaseSeed) * 0.08, 0.72, 1.32);
        t1.scale.set(1 / Math.sqrt(sy1), sy1, 1 / Math.sqrt(sy1));
        t1.rotation.z = -0.32 + Math.sin(simTimeSec * 17.0 + phaseSeed + 2.1) * 0.16;
      }

      const t2 = fb._flameRefs.t2;
      if (t2) {
        const sy2 = clamp(0.96 + Math.sin(simTimeSec * 17.1 + phaseSeed + 4.2) * 0.24, 0.72, 1.30);
        t2.scale.set(1 / Math.sqrt(sy2), sy2, 1 / Math.sqrt(sy2));
        t2.rotation.x = -0.28 + Math.sin(simTimeSec * 14.8 + phaseSeed + 4.2) * 0.14;
      }

      // 0.28秒間隔で既存ゼロアロケーションプールから軽量火の粉を1粒放出
      if (fb.emberTimer === undefined) {
        fb.emberTimer = (i % 4) * 0.07;
      }
      fb.emberTimer -= dt;
      if (fb.emberTimer <= 0) {
        fb.emberTimer = 0.28;
        const emberColor = Math.random() < 0.5 ? 0xf97316 : 0xfde047;
        spawnParticles(
          fb.x + (Math.random() - 0.5) * 0.26,
          fb.y + 0.62,
          fb.z + 0.04,
          emberColor,
          1,
          2.2
        );
      }
    }

    // 1) パンチ判定（ハイパー電池中のみ粉砕可能、通常パンチは弾かれて警告）
    if (punchBox.active && intersectsPointBox2D(fb.x, fb.y + 0.40, punchBox.x, punchBox.y, punchBox.rx, punchBox.ry)) {
      const fz = safeFinite(fb.z, Z_LAYERS.FIREBALL);
      if (isPower) {
        const fx = fb.x;
        const fy = fb.y;
        const awarded = awardSpawnedEntityScore(fb, SCORE_VALUES.SMASH_FIREBALL, isPower, fx, fy + 0.4, 'EXTINGUISH!', 'yellow', true);
        if (awarded > 0 || fb.countedForCap) {
          registerPunchHit(fx, fy + 0.80);
        }
        removeEntityMesh(fb.mesh);
        swapRemoveAt(entities.fireballs, i);
        sound.playSmash();
        gameState.hitstopTimer = 0.045;
        gameState.shakeTimer = 0.12;
        spawnParticles(fx, fy + 0.4, fz, 0xf97316, 16, 6.2);
        continue;
      } else {
        sound.playClang();
        spawnParticles(fb.x, fb.y + 0.4, fz, 0xf97316, 6, 3.8);
        enqueueFloatText(fb.x, fb.y + 0.72, 'HOT!', 'rose');
        applySafePunchRecoil(stageDef);
      }
    }

    // 2) ジャンプ飛び越えボーナス（2個目以降は DOUBLE! コンボ加算）
    if (!fb.jumpedOver && !player.grounded && !player.onLadder) {
      if (Math.abs(player.x - fb.x) < 0.56 && player.y > fb.y + 0.35 && player.y < fb.y + 2.0) {
        fb.jumpedOver = true;
        const awarded = awardJumpOverScore(fb, SCORE_VALUES.JUMP_FIREBALL, isPower, player.y + 0.35);
        if (awarded > 0) sound.playBonus();
      }
    }

    // 3) プレイヤー本体との接触判定
    if (Math.abs(player.x - fb.x) < 0.52 && Math.abs((player.y + 0.42) - (fb.y + 0.38)) < 0.52) {
      if (isPower) {
        const fx = fb.x;
        const fy = fb.y;
        const fz = safeFinite(fb.z, Z_LAYERS.FIREBALL);
        awardSpawnedEntityScore(fb, SCORE_VALUES.SMASH_FIREBALL, isPower, fx, fy + 0.4, 'POWER!', 'yellow', true);
        removeEntityMesh(fb.mesh);
        swapRemoveAt(entities.fireballs, i);
        sound.playSmash();
        spawnParticles(fx, fy + 0.4, fz, 0xfacc15, 16, 6.0);
        continue;
      } else {
        hurtPlayer(player.x < fb.x ? -1 : 1, { label: 'BURN!' });
        if (gameState.phase !== 'playing') return;
      }
    }
  }
}

/* ============================================================================
 * 7. 100m 杭の脈動＆開始ウェーブ誘導・木箱破壊・電池＆コイン回収
 * ========================================================================== */

/**
 * 100m 未引き抜きボルト杭の発光脈動および開始時下→上ウェーブ誘導を更新（文字ゼロ・初回参照キャッシュ付）
 */
function updateRivetsVisual() {
  if (entities.rivets.length === 0) return;
  const t = gameState.simTimeSec;
  const elapsed = safeFinite(gameState.elapsedStageSec, 0);

  for (let i = 0; i < entities.rivets.length; i++) {
    const r = entities.rivets[i];
    if (r.pulled || !r.mesh) {
      r._glowMesh = null;
      r._glowMeshRoot = null;
      continue;
    }
    if (r._glowMeshRoot !== r.mesh) {
      r._glowMeshRoot = r.mesh;
      r._glowMesh = r.mesh.getObjectByName('rivet-glow') || null;
    }

    // 開始 0.05〜0.68s に下階(2F)→上階(5F)へ 0.13s 刻みでキラッと 1.65x 脈動＋シアン小粒子 2 粒ずつ
    const tier = Math.max(0, safeFinite(r.floorIdx, 1) - 1);
    const waveStart = RIVET_WAVE_BASE_DELAY_SEC + tier * RIVET_WAVE_TIER_STEP_SEC;
    const waveEnd = waveStart + RIVET_WAVE_PULSE_DUR_SEC;
    let waveBoost = 0;

    if (elapsed >= waveStart && !r._waveSparked) {
      r._waveSparked = true;
      spawnParticles(r.x, r.y + 0.24, Z_LAYERS.RIVET, 0x67e8f9, 2, 3.6);
    }
    if (elapsed >= waveStart && elapsed <= waveEnd) {
      const u = clamp((elapsed - waveStart) / RIVET_WAVE_PULSE_DUR_SEC, 0, 1);
      waveBoost = Math.sin(u * Math.PI);
    }

    const bodyScale = waveBoost > 0 ? (1.0 + waveBoost * 0.22) : 1.0;
    r.mesh.scale.setScalar(bodyScale);

    const glow = r._glowMesh;
    if (glow) {
      const baseScale = 0.92 + Math.sin(t * 6.5 + i * 0.8) * 0.14;
      const finalScale = waveBoost > 0 ? Math.max(baseScale, 1.0 + waveBoost * 0.65) : baseScale;
      glow.scale.set(finalScale, finalScale, 1);
      glow.rotation.z = t * 2.2 + i;
    }
  }
}

/**
 * 木箱破壊（パンチまたはハイパー電池接触）と電池／コイン回収（ALL COINS +600! ＆ 周回別ハイパー時間）を更新
 * @param {number} dt
 * @param {object} punchBox
 * @param {object} diff
 */
function updateCratesAndPickups(dt, punchBox, diff) {
  const t = gameState.simTimeSec;
  const isPower = gameState.powerTimer > 0;

  // 1) 木箱
  for (let i = entities.crates.length - 1; i >= 0; i--) {
    const cr = entities.crates[i];
    if (!cr.alive) {
      removeEntityMesh(cr.mesh);
      swapRemoveAt(entities.crates, i);
      continue;
    }

    if (cr.hasBattery && cr.mesh) {
      cr.mesh.position.y = cr.y + Math.sin(t * 5.0 + i) * 0.04;
    }

    const hitByPunch =
      punchBox.active &&
      intersectsPointBox2D(cr.x, cr.y + 0.40, punchBox.x, punchBox.y, punchBox.rx, punchBox.ry);
    const hitByPowerRam =
      isPower &&
      Math.abs(player.x - cr.x) < 0.65 &&
      Math.abs((player.y + 0.42) - (cr.y + 0.40)) < 0.65;

    if (hitByPunch || hitByPowerRam) {
      const spawnX = cr.x;
      const spawnY = cr.y;
      const spawnZ = safeFinite(cr.z, Z_LAYERS.CRATE);
      const kind = cr.hasBattery ? 'battery' : 'coin';

      removeEntityMesh(cr.mesh);
      swapRemoveAt(entities.crates, i);

      sound.playSmash();
      gameState.hitstopTimer = 0.035;
      spawnParticles(spawnX, spawnY + 0.4, spawnZ, 0xb45309, 14, 5.5);
      addScore(SCORE_VALUES.CRATE_BREAK, spawnX, spawnY + 0.35, `BREAK! +${SCORE_VALUES.CRATE_BREAK}`, 'amber');
      if (hitByPunch) {
        registerPunchHit(spawnX, spawnY + 0.75);
      }
      const dropped = spawnPickupEntity(kind, spawnX, spawnY, false);
      if (dropped && kind === 'coin') {
        dropped.fromCrate = true;
      }
    }
  }

  // 2) ピックアップ（ハイパー電池／コイン・空中電池床面ガイドリングのボビング逆相殺固定）
  for (let i = entities.pickups.length - 1; i >= 0; i--) {
    const pk = entities.pickups[i];
    if (pk.collected) {
      removeEntityMesh(pk.mesh);
      swapRemoveAt(entities.pickups, i);
      continue;
    }

    const isBattery = pk.kind === 'battery';
    if (pk.mesh) {
      pk.mesh.rotation.y += dt * 3.2;
      const bobAmp = isBattery ? FLOATING_BATTERY_BOB_AMP : 0.10;
      const bobOffset = Math.sin(t * 4.5 + pk.x) * bobAmp;
      pk.mesh.position.y = pk.y + bobOffset;
      pk.mesh.position.z = safeFinite(pk.z, Z_LAYERS.PICKUP);

      if (isBattery && pk.isFloating) {
        if (pk._guideRingRoot !== pk.mesh) {
          pk._guideRingRoot = pk.mesh;
          pk._guideRing = pk.mesh.getObjectByName('battery-guide-ring') || null;
        }
        if (pk._guideRing) {
          const baseY = typeof pk._guideRing.userData.baseY === 'number'
            ? pk._guideRing.userData.baseY
            : (-FLOATING_BATTERY_Y_OFFSET + 0.03);
          pk._guideRing.position.y = baseY - bobOffset;
        }
      }
    } else {
      pk._guideRing = null;
      pk._guideRingRoot = null;
    }

    const pickupRx = isBattery ? 0.65 : 0.72;
    const pickupRy = isBattery ? FLOATING_BATTERY_PICKUP_RY : 0.88;
    if (Math.abs(player.x - pk.x) < pickupRx && Math.abs(player.y - pk.y) < pickupRy) {
      const kind = pk.kind;
      const px = pk.x;
      const py = pk.y;
      const pz = safeFinite(pk.z, Z_LAYERS.PICKUP);
      const fromCrate = Boolean(pk.fromCrate);
      removeEntityMesh(pk.mesh);
      swapRemoveAt(entities.pickups, i);

      if (kind === 'battery') {
        gameState.powerTimer = safeFinite(diff && diff.powerDuration, POWER_UP_DURATION);
        gameState.hudDirty = true;
        sound.playPowerUp();
        spawnParticles(px, py + 0.5, pz, 0xfacc15, 22, 6.5);
        addScore(SCORE_VALUES.BATTERY, px, py + 0.55, 'HYPER PUNCH!', 'yellow', false);
      } else {
        let triggeredAllCoins = false;
        if (!fromCrate && stageRuntime.stageCoinsRemaining > 0) {
          stageRuntime.stageCoinsRemaining = Math.max(0, stageRuntime.stageCoinsRemaining - 1);
          if (stageRuntime.stageCoinsRemaining === 0) {
            triggeredAllCoins = true;
          }
        }

        if (triggeredAllCoins) {
          if (typeof sound.playAllCoins === 'function') {
            sound.playAllCoins();
          } else {
            sound.playBonus();
          }
          spawnParticles(px, py + 0.5, pz, 0xfde047, 10, 4.5);
          spawnParticles(px, py + 0.6, pz, 0xfef08a, 10, 5.4);
          addScore(SCORE_VALUES.COIN, px, py + 0.42, `+${SCORE_VALUES.COIN}`, 'yellow');
          addScore(
            SCORE_VALUES.ALL_COINS_BONUS,
            px,
            py + 0.84,
            `ALL COINS +${SCORE_VALUES.ALL_COINS_BONUS}!`,
            'yellow',
            false
          );
        } else {
          sound.playBonus();
          spawnParticles(px, py + 0.5, pz, 0xfde047, 10, 4.5);
          addScore(SCORE_VALUES.COIN, px, py + 0.42, `+${SCORE_VALUES.COIN}`, 'yellow');
        }
      }
    }
  }
}

/* ============================================================================
 * 8. 統合更新エントリ（固定物理サブステップから毎ステップ呼び出し）
 * ========================================================================== */

/**
 * 75m 循環エレベーターをプレイヤー物理より先に更新する専用フック
 * （プレイヤーの乗車追従と前フレーム位置差分 prevY を厳密一致させるため分離）
 */
export function stepStageElevators() {
  if (stageRuntime.elevatorPlatforms.length === 0) return;
  const diff = getLoopDifficulty(gameState.loop);
  const elevSpeedMul = 0.92 + diff.conveyorSpeedMul * 0.08;
  updateElevatorPlatforms(gameState.simTimeSec, elevSpeedMul);
}

/**
 * 全4ステージのタイマー・台詞・ボス・タル・コンベア＆缶・ジャッキ・敵・火の玉・杭・木箱＆アイテムを一括更新
 * @param {number} dt 秒（固定サブステップ幅）
 */
export function updateAllEntities(dt) {
  if (gameState.phase !== 'playing') return;
  const stageDef = stageRuntime.stageDef;
  if (!stageDef) return;

  const safeDt = clamp(safeFinite(dt, 0), 0, 0.05);
  if (safeDt <= 0) return;

  // sessionId 連動・着地・はしご・エレベーター乗車時に滞空連続飛び越えカウンタをリセット
  const curSessionId = Math.floor(safeFinite(gameState.sessionId, 0));
  if (
    curSessionId !== lastEntitySessionId ||
    player.grounded ||
    player.onLadder ||
    player.onElevator
  ) {
    airJumpOverCount = 0;
  }
  lastEntitySessionId = curSessionId;

  // ステージ開始直後 0.65s 初手猶予タイマー更新（プレイヤー操作は即受付）
  const inReadyGrace = stageRuntime.readyGraceTimer > 0;
  if (inReadyGrace) {
    stageRuntime.readyGraceTimer = Math.max(0, stageRuntime.readyGraceTimer - safeDt);
  }

  const diff = getLoopDifficulty(gameState.loop);
  const punchBox = getPunchHitbox();

  updateStageTimers(safeDt, diff, inReadyGrace);
  if (gameState.phase !== 'playing') return;

  updateAmbientQuips(safeDt, stageDef);

  if (!inReadyGrace) {
    updateBoss(safeDt, stageDef, diff);
  }
  updateBarrels(safeDt, stageDef, diff, punchBox);
  if (gameState.phase !== 'playing') return;

  updateConveyorsAndCans(safeDt, stageDef, diff, punchBox, inReadyGrace);
  if (gameState.phase !== 'playing') return;

  updateJacks(safeDt, stageDef, punchBox);
  if (gameState.phase !== 'playing') return;

  updateEnemies(safeDt, stageDef, diff, punchBox);
  if (gameState.phase !== 'playing') return;

  updateFireballs(safeDt, stageDef, diff, punchBox, inReadyGrace);
  if (gameState.phase !== 'playing') return;

  updateRivetsVisual();
  updateCratesAndPickups(safeDt, punchBox, diff);
}

/* ============================================================================
 * 9. main.js 互換用再エクスポート（boss_ai.js ファサード維持）
 * ========================================================================== */

export { updateBossCollapseAnim } from './boss_ai.js?v=1';