/**
 * boss_ai.js
 * @version v1.4 (75m Double-Jack 2-Shot Pattern with Anti-Spam Failsafe & Spark Telegraph - Phase 6)
 * @changes
 *   - updateBossJackThrower() へ 75m ダブルジャッキ（2 個連続パターン）を実装（開幕 1 投目単発保証・連続 2 連発禁止・2 発目の同一速度/初速発射［遅延 diff.doubleJackDelay］・2 発目後のリカバリー間隔 Math.max(1.55, baseInterval * 1.18)・1 発目予約時のオレンジ火花 4 粒予兆）
 *   - ダブルジャッキ用ステート（jackShotCount / jackPendingSecond / jackLastWasDouble）を syncBossSession() で gameState.sessionId 連動リセット
 *
 * Tier 3A ボスAIモジュール：全4ステージの巨大ボス行動・100m大墜落演出管理
 */

import {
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
  bossCtrl,
  stageRuntime
} from './world_state.js?v=1';

import { sound } from './audio.js?v=1';
import { THREE, createBarrelMesh } from './materials.js?v=1';
import {
  world3D,
  spawnParticles,
  removeEntityMesh,
  spawnBarrelEntity,
  spawnJackEntity
} from './world.js?v=1';

import {
  expLerpAngle
} from './physics.js?v=1';

/** 100m ボス墜落開始音（playBossFall）の1回限定発火ガード ＆ セッション世代同期 */
let bossFallSoundPlayed = false;
let lastBossSessionId = -1;

/** 75m ダブルジャッキ（2個連続パターン）制御用ステート（sessionId 連動リセット） */
let jackShotCount = 0;
let jackPendingSecond = false;
let jackLastWasDouble = false;

/**
 * gameState.sessionId の変化を検知し、モジュール内部の一時ガードを確実に初期化
 */
function syncBossSession() {
  const curSessionId = Math.floor(safeFinite(gameState.sessionId, 0));
  if (curSessionId !== lastBossSessionId) {
    lastBossSessionId = curSessionId;
    bossFallSoundPlayed = false;
    jackShotCount = 0;
    jackPendingSecond = false;
    jackLastWasDouble = false;
  }
}

/* ============================================================================
 * 1. 巨大ボス AI ＆ 全4ステージ固有行動（タル投下 / 巡回 / ジャッキ投下 / 杭防衛）
 * ========================================================================== */

/**
 * 25m：4段階タル転がし演出（待機 → タル山から掴む → 持ち上げ → 押し出し転がし）
 * @param {number} dt
 * @param {object} stageDef
 * @param {object} diff 周回難易度設定
 */
function updateBossBarrelThrower(dt, stageDef, diff) {
  const bDef = stageDef.boss;
  const bossFloor = stageDef.floors[bDef.floorIdx];
  const bossBaseX = bossCtrl.x;
  const bossBaseY = bossCtrl.y;
  const stackTopX = -4.56;
  const stackTopY = getFloorY(bossFloor, stackTopX) + 1.05;
  const stackTopZ = -0.03;
  const grabEndZ = 0.24;
  const throwTempo = Math.max(0.5, safeFinite(diff && diff.bossThrowTempo, 1.0));

  if (bossCtrl.phase === 'idle') {
    bossCtrl.rotY = expLerpAngle(bossCtrl.rotY, Math.PI * 0.42, 8, dt);
    if (world3D.bossGroup) world3D.bossGroup.rotation.y = bossCtrl.rotY;

    bossCtrl.spawnTimer -= dt;
    if (bossCtrl.spawnTimer <= 0) {
      bossCtrl.phase = 'grab';
      bossCtrl.timer = 0;
      bossCtrl.released = false;
      bossCtrl.nextIsIron = Math.random() < diff.ironRatio;

      if (bossCtrl.heldMesh) {
        removeEntityMesh(bossCtrl.heldMesh);
        bossCtrl.heldMesh = null;
      }
      const held = createBarrelMesh(bossCtrl.nextIsIron);
      held.position.set(stackTopX, stackTopY, stackTopZ);
      held.scale.setScalar(0.85);
      if (world3D.entityGroup) world3D.entityGroup.add(held);
      bossCtrl.heldMesh = held;

      if (bossCtrl.nextIsIron) {
        spawnParticles(stackTopX, stackTopY + 0.2, 0.2, 0x38bdf8, 8, 3.2);
      }
      if (world3D.bossAnim) {
        world3D.bossAnim.play('Walking', { timeScale: 1.2 * throwTempo });
      }
    }
    return;
  }

  bossCtrl.timer += dt * throwTempo;

  if (bossCtrl.phase === 'grab') {
    const p = clamp(bossCtrl.timer / 0.34, 0, 1);
    bossCtrl.rotY = expLerpAngle(bossCtrl.rotY, -Math.PI * 0.42, 14 * throwTempo, dt);
    if (world3D.bossGroup) world3D.bossGroup.rotation.y = bossCtrl.rotY;

    if (bossCtrl.heldMesh) {
      const targetX = bossBaseX - 0.65;
      const targetY = bossBaseY + 1.05;
      bossCtrl.heldMesh.position.set(
        lerp(stackTopX, targetX, p),
        lerp(stackTopY, targetY, p),
        lerp(stackTopZ, grabEndZ, p)
      );
      bossCtrl.heldMesh.scale.setScalar(lerp(0.85, 1.0, p));
    }
    if (p >= 1) {
      bossCtrl.phase = 'lift';
      bossCtrl.timer = 0;
    }
  } else if (bossCtrl.phase === 'lift') {
    const p = clamp(bossCtrl.timer / 0.42, 0, 1);
    bossCtrl.rotY = expLerpAngle(bossCtrl.rotY, Math.PI * 0.46, 11 * throwTempo, dt);
    if (world3D.bossGroup) world3D.bossGroup.rotation.y = bossCtrl.rotY;

    if (bossCtrl.heldMesh) {
      const arcAngle = lerp(Math.PI, 0.12, p);
      const radius = 0.72;
      bossCtrl.heldMesh.position.set(
        bossBaseX + Math.cos(arcAngle) * radius,
        bossBaseY + 1.1 + Math.sin(p * Math.PI) * 0.48,
        lerp(grabEndZ, Z_LAYERS.HAZARD, p) + Math.sin(p * Math.PI) * 0.22
      );
      bossCtrl.heldMesh.rotation.z -= dt * 3.5 * throwTempo;
    }
    if (p >= 1) {
      bossCtrl.phase = 'throw';
      bossCtrl.timer = 0;
      if (world3D.bossAnim) {
        world3D.bossAnim.play('Punch', {
          loop: THREE.LoopOnce,
          timeScale: 1.45 * throwTempo,
          fade: 0.05,
          force: true
        });
      }
    }
  } else if (bossCtrl.phase === 'throw') {
    if (!bossCtrl.released && bossCtrl.timer >= 0.11) {
      bossCtrl.released = true;
      const relX = bossBaseX + 0.92;
      const relY = bossBaseY + 1.0;

      if (bossCtrl.heldMesh) {
        removeEntityMesh(bossCtrl.heldMesh);
        bossCtrl.heldMesh = null;
      }

      sound.playPunch();
      spawnParticles(relX, relY, 0.15, bossCtrl.nextIsIron ? 0x38bdf8 : 0xfbbf24, 7, 3.6);
      const baseVx = (bossCtrl.nextIsIron ? 3.45 : 2.95) * diff.barrelSpeedMul;
      spawnBarrelEntity(bossCtrl.nextIsIron, relX, relY, baseVx, 1.5, bDef.floorIdx, true);
    } else if (!bossCtrl.released && bossCtrl.heldMesh) {
      bossCtrl.heldMesh.position.x += dt * 2.4 * throwTempo;
      bossCtrl.heldMesh.position.y -= dt * 0.8 * throwTempo;
    }

    if (bossCtrl.timer >= 0.42) {
      bossCtrl.phase = 'idle';
      bossCtrl.timer = 0;
      if (world3D.bossAnim) world3D.bossAnim.play('Idle');
      bossCtrl.spawnTimer = Math.max(
        diff.barrelIntervalMin,
        diff.barrelIntervalBase - gameState.elapsedStageSec * 0.012
      );
    }
  }
}

/**
 * 50m / 100m：ボス巡回行動（左右往復＋100m威嚇）
 * @param {number} dt
 * @param {object} stageDef
 * @param {object} diff
 */
function updateBossPatrol(dt, stageDef, diff) {
  const bDef = stageDef.boss;
  const fl = stageDef.floors[bDef.floorIdx];
  if (!fl) return;

  const speed = safeFinite(bDef.speed, 1.2) * (0.9 + diff.barrelSpeedMul * 0.15);
  bossCtrl.x += bossCtrl.dir * speed * dt;

  if (bossCtrl.x >= bDef.patrolMax) {
    bossCtrl.x = bDef.patrolMax;
    bossCtrl.dir = -1;
  } else if (bossCtrl.x <= bDef.patrolMin) {
    bossCtrl.x = bDef.patrolMin;
    bossCtrl.dir = 1;
  }

  bossCtrl.y = getFloorY(fl, bossCtrl.x);
  bossCtrl.z = Z_LAYERS.BOSS;
  const targetRotY = bossCtrl.dir > 0 ? Math.PI * 0.35 : -Math.PI * 0.35;
  bossCtrl.rotY = expLerpAngle(bossCtrl.rotY, targetRotY, 8, dt);

  if (world3D.bossGroup) {
    world3D.bossGroup.position.set(bossCtrl.x, bossCtrl.y, bossCtrl.z);
    world3D.bossGroup.rotation.y = bossCtrl.rotY;
  }
}

/**
 * 75m：5F 左端からバウンドジャッキを発射するボス行動（ダブルジャッキ 2 連発対応）
 * @param {number} dt
 * @param {object} stageDef
 * @param {object} diff
 */
function updateBossJackThrower(dt, stageDef, diff) {
  const spawner = stageDef.jackSpawner;
  if (!spawner) return;

  bossCtrl.rotY = expLerpAngle(bossCtrl.rotY, Math.PI * 0.44, 8, dt);
  if (world3D.bossGroup) world3D.bossGroup.rotation.y = bossCtrl.rotY;

  stageRuntime.jackSpawnTimer -= dt;
  if (stageRuntime.jackSpawnTimer <= 0) {
    const fl = stageDef.floors[spawner.floorIdx];
    const startY = getFloorY(fl, spawner.startX) + 0.55;
    const vx = spawner.speed * diff.jackSpeedMul;
    const vy = spawner.bounceVy;

    spawnJackEntity(spawner.startX, startY, vx, vy, spawner.floorIdx);
    sound.playPunch();
    spawnParticles(spawner.startX, startY, 0.15, 0xfde047, 7, 3.5);

    if (world3D.bossAnim) {
      world3D.bossAnim.play('Punch', {
        loop: THREE.LoopOnce,
        timeScale: 1.5,
        fade: 0.05,
        force: true
      });
    }

    const baseInterval = Math.max(
      0.95,
      diff.jackInterval - gameState.elapsedStageSec * 0.008
    );

    if (jackPendingSecond) {
      // 2 発目発射完了：次の通常発射まで広めの安全突破窓を確保
      jackPendingSecond = false;
      jackLastWasDouble = true;
      stageRuntime.jackSpawnTimer = Math.max(1.55, baseInterval * 1.18);
    } else {
      // 開幕 1 投目は単発保証、直前が 2 連発だった場合も必ず単発を挟む
      const doubleChance = clamp(safeFinite(diff && diff.doubleJackChance, 0), 0, 1);
      const canTriggerDouble = jackShotCount >= 1 && !jackLastWasDouble && doubleChance > 0;
      jackShotCount += 1;

      if (canTriggerDouble && Math.random() < doubleChance) {
        jackPendingSecond = true;
        const doubleDelay = clamp(safeFinite(diff && diff.doubleJackDelay, 0.62), 0.50, 0.85);
        stageRuntime.jackSpawnTimer = doubleDelay;
        // 2 連発予約のさりげないオレンジ火花予兆
        spawnParticles(spawner.startX, startY + 0.12, Z_LAYERS.HAZARD, 0xf97316, 4, 4.2);
      } else {
        jackLastWasDouble = false;
        stageRuntime.jackSpawnTimer = baseInterval;
      }
    }
  }
}

/**
 * ボス行動ディスパッチャ
 * @param {number} dt
 * @param {object} stageDef
 * @param {object} diff
 */
export function updateBoss(dt, stageDef, diff) {
  syncBossSession();
  if (bossCtrl.mode === 'barrel_thrower') {
    updateBossBarrelThrower(dt, stageDef, diff);
  } else if (bossCtrl.mode === 'patrol_boss' || bossCtrl.mode === 'rivet_boss') {
    updateBossPatrol(dt, stageDef, diff);
  } else if (bossCtrl.mode === 'jack_thrower') {
    updateBossJackThrower(dt, stageDef, diff);
  }
}

/* ============================================================================
 * 2. 100m 全8本杭抜き完了後のボス大墜落＆着地衝撃演出
 * ========================================================================== */

/**
 * 100m 全8本杭抜き完了後のボス約12m大墜落＆着地衝撃演出（rivet_collapse フェーズ専用）
 * @param {number} dt 秒
 */
export function updateBossCollapseAnim(dt) {
  syncBossSession();
  const safeDt = clamp(safeFinite(dt, 0), 0, 0.05);
  if (!world3D.bossGroup) return;

  bossCtrl.z = Z_LAYERS.BOSS;

  if (bossCtrl.collapseDelay > 0) {
    bossFallSoundPlayed = false;
    bossCtrl.collapseDelay = Math.max(0, bossCtrl.collapseDelay - safeDt);
    // 墜落直前のガタガタ震え
    const jitter = Math.sin(gameState.simTimeSec * 45.0) * 0.09;
    world3D.bossGroup.position.set(bossCtrl.x + jitter, bossCtrl.y, bossCtrl.z);
    return;
  }

  if (!bossCtrl.collapseLanded) {
    if (!bossFallSoundPlayed) {
      bossFallSoundPlayed = true;
      if (typeof sound.playBossFall === 'function') {
        sound.playBossFall();
      }
    }

    bossCtrl.vy -= 21.0 * safeDt;
    bossCtrl.y += bossCtrl.vy * safeDt;
    world3D.bossGroup.rotation.z += safeDt * 4.2;

    if (bossCtrl.y <= 0.0) {
      bossCtrl.y = 0.0;
      bossCtrl.vy = 0;
      bossCtrl.collapseLanded = true;
      bossFallSoundPlayed = false;
      bossCtrl.phase = 'defeated';
      gameState.shakeTimer = 0.36;

      world3D.bossGroup.rotation.z = Math.PI; // 頭から真っ逆さまに激突
      if (typeof sound.playBossStomp === 'function') {
        sound.playBossStomp();
      } else {
        sound.playSmash();
      }
      spawnParticles(bossCtrl.x, 0.4, 0, 0xdc2626, 26, 7.2);
      spawnParticles(bossCtrl.x, 0.4, 0, 0xfef08a, 18, 6.2);

      if (world3D.bossAnim) {
        world3D.bossAnim.play('Death', { loop: THREE.LoopOnce, force: true });
      }
    }
    world3D.bossGroup.position.set(bossCtrl.x, bossCtrl.y, bossCtrl.z);
  }
}