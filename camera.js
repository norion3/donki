/**
 * camera.js
 * @version v1.3 (3-Stage Clear Abduction & Escape-Ladder Up-Tilt Camera - Phase 7)
 * @changes
 *   - stage_clear フェーズのカメラ演出を 3 段階へ拡張（0.00〜1.55秒：喜びクローズアップズーム → 1.55〜2.85秒：1.42倍引きパン＆右寄せ +0.38・上寄せ +0.55 → 2.85秒以降：巨体用 2 本脱出ハシゴ登りに合わせた緩やか上チルト +0.55 → +1.35）
 *
 * Tier 2 機構モジュール：縦横自動フィットカメラワーク・演出ズーム制御・3D→2D投影ユーティリティ
 */

import {
  CAMERA_TOWER_CENTER_Y,
  CAMERA_FOV,
  STAGE_TOP_Y,
  AFTERGLOW_CLEAR_MS,
  AFTERGLOW_RIVET_COLLAPSE_MS,
  clamp,
  safeFinite
} from './constants.js?v=1';

import {
  gameState,
  player,
  stageRuntime,
  viewportState
} from './world_state.js?v=1';

import { THREE } from './materials.js?v=1';
import { world3D } from './world.js?v=1';

/* ============================================================================
 * 1. カメラ内部ステート ＆ 事前確保ワークバッファ（GCスパイク根絶）
 * ========================================================================== */

/** 通常プレイ時のカメラ見下ろし縦オフセット（3D透視ソルバーと厳密一致） */
const CAM_Y_OFFSET = 0.90;

/** ステージ3D境界の物理基準値（Z奥行き張り出し込み） */
const STAGE_HEAD_EXTRA_Y = 1.22; // ヒロイン頭頂(1.12) + 安全余白(0.10)
const STAGE_TOP_FRONT_Z = 0.35;  // ヒロイン前面Z
const STAGE_BOTTOM_Y = -0.55;    // 1F鉄骨下面 + 土台縁
const STAGE_BOTTOM_FRONT_Z = 1.00;
const STAGE_HALF_WIDTH_X = 5.68; // 左右支柱外縁
const STAGE_SIDE_FRONT_Z = 1.11;

/** 実測可視バンド内の基本余白（CSS px） */
const PLAYABLE_PAD_TOP_PX = 10;
const PLAYABLE_PAD_BOT_PX = 8;
const PLAYABLE_PAD_SIDE_PX = 4;

/** 通常クリア時の3段階カメラ定数（喜びズーム → 1.42x引きパン → 2本脱出ハシゴ登り緩やか上チルト） */
const CLEAR_PAN_START_SEC = 1.55;
const CLEAR_TILT_START_SEC = 2.85;
const CLEAR_TILT_DUR_SEC = 1.20;
const CLEAR_PAN_Z_MUL = 1.42;
const CLEAR_PAN_OFFSET_X = 0.38;
const CLEAR_PAN_OFFSET_Y = 0.55;
const CLEAR_TILT_OFFSET_Y = 1.35;

/** 100m 崩落時の全体引き→6Fズーム切替時刻（秒） */
const COLLAPSE_ZOOM_START_SEC = 1.65;

const camState = {
  currentY: CAMERA_TOWER_CENTER_Y,
  lookX: 0,
  lookY: CAMERA_TOWER_CENTER_Y,
  lookZ: 0
};

/** getCameraFraming() 用再利用出力オブジェクト（毎フレーム生成ゼロ） */
const framingResult = {
  baseZ: 33.0,
  idealCenterY: CAMERA_TOWER_CENTER_Y,
  stageMidY: CAMERA_TOWER_CENTER_Y,
  maxFollowWorld: 0,
  aspect: 390 / 844
};

/** フレーミング計算キャッシュ（入力同一時は反復計算スキップ） */
const framingCache = {
  vw: -1,
  vh: -1,
  topOcc: -1,
  botOcc: -1,
  goalY: -1,
  fovDeg: -1
};

/** projectWorldToScreen() 用事前確保 Vector3 ＆ 出力バッファ */
const _projVec = new THREE.Vector3();
const _defaultProjOut = { x: 0, y: 0, visible: false };

/**
 * フレームレート非依存の指数補間係数を算出（30Hz / 60Hz / 120Hz 完全一致）
 * @param {number} rate 追従速度係数（1/秒）
 * @param {number} dt 秒
 * @returns {number}
 */
function expSmoothFactor(rate, dt) {
  const safeDt = clamp(safeFinite(dt, 0), 0, 0.05);
  return 1 - Math.exp(-Math.max(0.01, rate) * safeDt);
}

/**
 * 実3D透視カメラ（目位置 (0, camY + camYOff, camZ)、注視点 (0, camY, 0)）における
 * 任意3D点 (0, wy, wz) の NDC Y 座標をゼロアロケーションで算出
 */
function projectPointNdcY(wy, wz, camY, camZ, camYOff, tanHalfFov) {
  const fLen = Math.hypot(camYOff, camZ);
  const fy = -camYOff / fLen;
  const fz = -camZ / fLen;
  const uy = -fz;
  const uz = fy;

  const dy = wy - (camY + camYOff);
  const dz = wz - camZ;
  const depth = Math.max(0.1, dy * fy + dz * fz);
  const camSpaceY = dy * uy + dz * uz;
  return camSpaceY / (depth * tanHalfFov);
}

/**
 * 実3D透視カメラにおける任意3D点 (wx, wy, wz) の NDC X 座標をゼロアロケーションで算出
 */
function projectPointNdcX(wx, wy, wz, camY, camZ, camYOff, tanHalfFov, aspect) {
  const fLen = Math.hypot(camYOff, camZ);
  const fy = -camYOff / fLen;
  const fz = -camZ / fLen;

  const dy = wy - (camY + camYOff);
  const dz = wz - camZ;
  const depth = Math.max(0.1, dy * fy + dz * fz);
  return wx / (depth * tanHalfFov * aspect);
}

/* ============================================================================
 * 2. 完全機種非依存・実3D透視投影5回反復フレーミング計算
 * ========================================================================== */

/**
 * 実測画面サイズ・上部HUD下端（topOccPx）・下部操作部上端（botOccPx）および
 * 現在ステージのヒロイン高さ（heroine.y）から、3D奥行き張り出しを含めて
 * タワー全体が可視領域へぴったり収まるカメラ距離・注視点Y・安全追従幅を算出
 * @returns {{baseZ: number, idealCenterY: number, stageMidY: number, maxFollowWorld: number, aspect: number}}
 */
export function getCameraFraming() {
  const vw = Math.max(1, safeFinite(viewportState.w, 390));
  const vh = Math.max(1, safeFinite(viewportState.h, 844));
  const aspect = clamp(vw / vh, 0.28, 3.0);

  const fovDeg = world3D.camera ? safeFinite(world3D.camera.fov, CAMERA_FOV) : CAMERA_FOV;

  // 実測UI占有帯（dom_ui.js v1.5 の topOccPx / botOccPx を優先参照し、未定義時は既存値へ安全フォールバック）
  const fallbackTop = safeFinite(viewportState.safeTopPx, 52) + safeFinite(viewportState.topHudH, 30);
  const fallbackBot = safeFinite(viewportState.bottomDeckH, 136);
  const topOcc = clamp(
    Number.isFinite(viewportState.topOccPx) ? viewportState.topOccPx : fallbackTop,
    0,
    vh * 0.42
  );
  const botOcc = clamp(
    Number.isFinite(viewportState.botOccPx) ? viewportState.botOccPx : fallbackBot,
    0,
    vh * 0.42
  );

  const def = stageRuntime.stageDef;
  const goalY = (def && def.heroine && Number.isFinite(def.heroine.y))
    ? def.heroine.y
    : STAGE_TOP_Y;

  if (
    framingCache.vw === vw &&
    framingCache.vh === vh &&
    framingCache.topOcc === topOcc &&
    framingCache.botOcc === botOcc &&
    framingCache.goalY === goalY &&
    framingCache.fovDeg === fovDeg
  ) {
    return framingResult;
  }

  framingCache.vw = vw;
  framingCache.vh = vh;
  framingCache.topOcc = topOcc;
  framingCache.botOcc = botOcc;
  framingCache.goalY = goalY;
  framingCache.fovDeg = fovDeg;

  const vFovRad = THREE.MathUtils.degToRad(fovDeg);
  const tanHalfFov = Math.max(0.05, Math.tan(vFovRad * 0.5));

  // 実プレイ可視バンドの目標 NDC 範囲
  const playableTop = clamp(topOcc + PLAYABLE_PAD_TOP_PX, 0, vh * 0.46);
  const playableBot = clamp(vh - botOcc - PLAYABLE_PAD_BOT_PX, vh * 0.54, vh);
  const ndcTopTarget = 1.0 - 2.0 * (playableTop / vh);
  const ndcBotTarget = 1.0 - 2.0 * (playableBot / vh);
  const ndcSpanV = Math.max(0.25, ndcTopTarget - ndcBotTarget);
  const ndcMidV = 0.5 * (ndcTopTarget + ndcBotTarget);
  const ndcHalfH = Math.max(0.5, 1.0 - 2.0 * (PLAYABLE_PAD_SIDE_PX / vw));

  const yTopW = goalY + STAGE_HEAD_EXTRA_Y;
  const yBotW = STAGE_BOTTOM_Y;
  const stageMidY = 0.5 * (yTopW + yBotW);

  // 初期推定値
  const zForWidth = (STAGE_HALF_WIDTH_X / (ndcHalfH * tanHalfFov * aspect)) + STAGE_SIDE_FRONT_Z;
  const zForHeight = ((yTopW - yBotW) / (ndcSpanV * tanHalfFov)) + Math.max(STAGE_TOP_FRONT_Z, STAGE_BOTTOM_FRONT_Z);
  let camZ = clamp(Math.max(zForWidth, zForHeight), 14.0, 65.0);
  let camY = stageMidY - ndcMidV * camZ * tanHalfFov;

  // 実3D透視投影の5回反復収束（Z張り出し・見下ろし角を含め 0.01px 精度で一致）
  for (let iter = 0; iter < 5; iter++) {
    const ndcT = projectPointNdcY(yTopW, STAGE_TOP_FRONT_Z, camY, camZ, CAM_Y_OFFSET, tanHalfFov);
    const ndcB = projectPointNdcY(yBotW, STAGE_BOTTOM_FRONT_Z, camY, camZ, CAM_Y_OFFSET, tanHalfFov);
    const ndcR = projectPointNdcX(STAGE_HALF_WIDTH_X, stageMidY, STAGE_SIDE_FRONT_Z, camY, camZ, CAM_Y_OFFSET, tanHalfFov, aspect);

    const curSpanV = Math.max(0.01, ndcT - ndcB);
    const curMidV = 0.5 * (ndcT + ndcB);
    const scaleReq = Math.max(curSpanV / ndcSpanV, ndcR / ndcHalfH);

    if (Math.abs(scaleReq - 1.0) > 0.0002) {
      camZ = clamp(camZ * scaleReq, 14.0, 65.0);
    }
    camY += (curMidV - ndcMidV) * (camZ * tanHalfFov);
  }

  // 残余上下余白から安全な縦追従上限（maxFollowWorld）を算出（HUD被り・下端見切れを物理遮断）
  const finalNdcT = projectPointNdcY(yTopW, STAGE_TOP_FRONT_Z, camY, camZ, CAM_Y_OFFSET, tanHalfFov);
  const finalNdcB = projectPointNdcY(yBotW, STAGE_BOTTOM_FRONT_Z, camY, camZ, CAM_Y_OFFSET, tanHalfFov);
  const syT = (1.0 - finalNdcT) * 0.5 * vh;
  const syB = (1.0 - finalNdcB) * 0.5 * vh;
  const sparePx = Math.min(syT - playableTop, playableBot - syB);
  const worldPerPx = (2.0 * camZ * tanHalfFov) / vh;
  const maxFollowWorld = Math.max(0, sparePx * worldPerPx * 0.5);

  framingResult.baseZ = camZ;
  framingResult.idealCenterY = camY;
  framingResult.stageMidY = stageMidY;
  framingResult.maxFollowWorld = maxFollowWorld;
  framingResult.aspect = aspect;
  return framingResult;
}

/* ============================================================================
 * 3. カメラ即時スナップ（ステージ開始・リトライ・リサイズ時のガタつき防止）
 * ========================================================================== */

/**
 * カメラを現在ステージの理想位置へ補間なしで即時スナップ
 */
export function snapCameraToStage() {
  const camera = world3D.camera;
  if (!camera) return;

  const { baseZ, idealCenterY, stageMidY, maxFollowWorld } = getCameraFraming();
  const isIntro = gameState.phase === 'intro';
  const px = safeFinite(player.x, 0);
  const py = safeFinite(player.y, 0);

  const followY = isIntro ? 0 : clamp((py - stageMidY) * 0.025, -maxFollowWorld, maxFollowWorld);
  const targetY = idealCenterY + followY;
  const subtleX = isIntro ? 0 : px * 0.08;

  camState.currentY = targetY;
  camState.lookX = subtleX * 0.45;
  camState.lookY = targetY;
  camState.lookZ = 0;

  camera.position.set(subtleX, targetY + CAM_Y_OFFSET, baseZ);
  camera.lookAt(camState.lookX, camState.lookY, camState.lookZ);

  if (world3D.scene && world3D.scene.fog) {
    world3D.scene.fog.near = baseZ + 16;
    world3D.scene.fog.far = baseZ + 62;
  }
  const desiredFar = Math.max(150, baseZ + 100);
  if (Math.abs(camera.far - desiredFar) > 1) {
    camera.far = desiredFar;
    camera.updateProjectionMatrix();
  }
}

/* ============================================================================
 * 4. 毎フレーム カメラ更新（OP全景・クリア3段階・100m崩落2段階・ゲームオーバー）
 * ========================================================================== */

/**
 * 現在の gameState.phase に応じた最適なカメラ位置・注視点・霧範囲を更新
 * @param {number} dt 秒（クランプ済み経過時間）
 */
export function updateCamera(dt) {
  const camera = world3D.camera;
  if (!camera) return;

  const safeDt = clamp(safeFinite(dt, 0), 0, 0.05);
  const { baseZ, idealCenterY, stageMidY, maxFollowWorld, aspect } = getCameraFraming();

  // カメラ距離に応じて霧と描画遠クリップ面を自動最適化
  if (world3D.scene && world3D.scene.fog) {
    world3D.scene.fog.near = baseZ + 16;
    world3D.scene.fog.far = baseZ + 62;
  }
  const desiredFar = Math.max(150, baseZ + 100);
  if (Math.abs(camera.far - desiredFar) > 1) {
    camera.far = desiredFar;
    camera.updateProjectionMatrix();
  }

  // 画面シェイク減衰（時間ベース）
  let shakeX = 0;
  let shakeY = 0;
  if (gameState.shakeTimer > 0) {
    gameState.shakeTimer = Math.max(0, gameState.shakeTimer - safeDt);
    const amp = gameState.shakeTimer * (gameState.phase === 'gameover' ? 0.55 : 0.85);
    shakeX = (Math.random() - 0.5) * amp;
    shakeY = (Math.random() - 0.5) * amp;
  }

  // --------------------------------------------------------------------------
  // 0) 初回オープニング演出（intro）：タワー全景を中央基準で安定維持
  // --------------------------------------------------------------------------
  if (gameState.phase === 'intro') {
    const kWide = expSmoothFactor(5.5, safeDt);

    camState.currentY += (idealCenterY - camState.currentY) * kWide;
    camState.lookX += (0 - camState.lookX) * kWide;
    camState.lookY = camState.currentY;
    camState.lookZ += (0 - camState.lookZ) * kWide;

    camera.position.x += (0 - camera.position.x) * kWide + shakeX;
    camera.position.y = camState.currentY + CAM_Y_OFFSET + shakeY;
    camera.position.z += (baseZ - camera.position.z) * kWide;
    camera.lookAt(camState.lookX, camState.lookY, camState.lookZ);
    return;
  }

  // --------------------------------------------------------------------------
  // A) ステージクリア3段階カメラ
  //    (0〜1.55s 喜びズーム → 1.55〜2.85s 1.42x引きパン → 2.85s〜 2本脱出ハシゴ緩やか上チルト)
  // --------------------------------------------------------------------------
  if (gameState.phase === 'stage_clear') {
    const def = stageRuntime.stageDef;
    const hr = def && def.heroine ? def.heroine : { x: 0.7, y: 14.85, clearPlayerX: -0.25, clearFriendX: 0.85 };
    const midX = ((safeFinite(hr.clearPlayerX, hr.x - 0.5) + safeFinite(hr.clearFriendX, hr.x + 0.5)) * 0.5);
    const clearY = safeFinite(hr.y, 14.85);
    const baseClearZ = clamp(3.6 / Math.max(0.45, aspect), 5.2, 8.6);

    const totalClearSec = AFTERGLOW_CLEAR_MS * 0.001;
    const elapsedClearSec = clamp(
      totalClearSec - safeFinite(gameState.afterglowTimer, 0),
      0,
      totalClearSec
    );
    const isPanPhase = elapsedClearSec >= CLEAR_PAN_START_SEC;
    const isTiltPhase = elapsedClearSec >= CLEAR_TILT_START_SEC;

    let panOffsetY = 0;
    if (isTiltPhase) {
      const tiltU = clamp((elapsedClearSec - CLEAR_TILT_START_SEC) / CLEAR_TILT_DUR_SEC, 0, 1);
      panOffsetY = CLEAR_PAN_OFFSET_Y + (CLEAR_TILT_OFFSET_Y - CLEAR_PAN_OFFSET_Y) * tiltU;
    } else if (isPanPhase) {
      panOffsetY = CLEAR_PAN_OFFSET_Y;
    }

    const targetX = isPanPhase ? midX + CLEAR_PAN_OFFSET_X : midX;
    const targetCamY = clearY + 1.15 + panOffsetY;
    const targetLookY = clearY + 0.55 + panOffsetY;
    const targetZ = isPanPhase ? baseClearZ * CLEAR_PAN_Z_MUL : baseClearZ;

    const kPos = expSmoothFactor(isTiltPhase ? 3.2 : (isPanPhase ? 4.4 : 3.8), safeDt);
    const kLook = expSmoothFactor(isTiltPhase ? 3.6 : (isPanPhase ? 4.8 : 4.4), safeDt);

    camera.position.x += (targetX - camera.position.x) * kPos + shakeX;
    camera.position.y += (targetCamY - camera.position.y) * kPos + shakeY;
    camera.position.z += (targetZ - camera.position.z) * kPos;

    camState.lookX += (targetX - camState.lookX) * kLook;
    camState.lookY += (targetLookY - camState.lookY) * kLook;
    camState.lookZ += (0 - camState.lookZ) * kLook;

    camera.lookAt(camState.lookX, camState.lookY, camState.lookZ);
    return;
  }

  // --------------------------------------------------------------------------
  // B) 100m 全杭抜き完了・2段階カメラ演出（0〜1.65s 全体引き → 1.65s以降 6Fヒロインへズーム）
  // --------------------------------------------------------------------------
  if (gameState.phase === 'rivet_collapse') {
    const totalCollapseSec = AFTERGLOW_RIVET_COLLAPSE_MS * 0.001;
    const elapsedCollapseSec = clamp(
      totalCollapseSec - safeFinite(gameState.afterglowTimer, 0),
      0,
      totalCollapseSec
    );

    if (elapsedCollapseSec < COLLAPSE_ZOOM_START_SEC) {
      // 第1段階（0.00〜1.65秒）：タワー全体引きを維持し、1Fへのボス大墜落と激突を明確に見せる
      const kWide = expSmoothFactor(4.5, safeDt);

      camState.currentY += (idealCenterY - camState.currentY) * kWide;
      camState.lookX += (0 - camState.lookX) * kWide;
      camState.lookY = camState.currentY;
      camState.lookZ += (0 - camState.lookZ) * kWide;

      camera.position.x += (0 - camera.position.x) * kWide + shakeX;
      camera.position.y += ((idealCenterY + CAM_Y_OFFSET) - camera.position.y) * kWide + shakeY;
      camera.position.z += (baseZ - camera.position.z) * kWide;

      camera.lookAt(camState.lookX, camState.lookY, camState.lookZ);
      return;
    }

    // 第2段階（1.65秒以降）：自キャラの6F合流跳躍に合わせてヒロインバルコニーへ滑らかズーム
    const def = stageRuntime.stageDef;
    const hr = def && def.heroine ? def.heroine : { x: 0.0, y: 14.70, clearPlayerX: -0.60, clearFriendX: 0.55 };
    const midX = ((safeFinite(hr.clearPlayerX, hr.x - 0.60) + safeFinite(hr.clearFriendX, hr.x + 0.55)) * 0.5);
    const clearY = safeFinite(hr.y, 14.70);
    const clearZ = clamp(3.6 / Math.max(0.45, aspect), 5.2, 8.6);

    const kPos = expSmoothFactor(3.8, safeDt);
    const kLook = expSmoothFactor(4.4, safeDt);

    camera.position.x += (midX - camera.position.x) * kPos + shakeX;
    camera.position.y += ((clearY + 1.15) - camera.position.y) * kPos + shakeY;
    camera.position.z += (clearZ - camera.position.z) * kPos;

    camState.lookX += (midX - camState.lookX) * kLook;
    camState.lookY += ((clearY + 0.55) - camState.lookY) * kLook;
    camState.lookZ += (0 - camState.lookZ) * kLook;

    camera.lookAt(camState.lookX, camState.lookY, camState.lookZ);
    return;
  }

  // --------------------------------------------------------------------------
  // C) ゲームオーバー演出ズーム（離れたロボットが崩れ落ちる動きをアップ表示）
  // --------------------------------------------------------------------------
  if (gameState.phase === 'gameover') {
    const px = safeFinite(player.x, 0);
    const py = safeFinite(player.y, 0);
    const pz = world3D.playerGroup ? safeFinite(world3D.playerGroup.position.z, 0) : 0;
    const failZ = clamp(3.15 / Math.max(0.45, aspect), 4.6, 7.6);

    const kPos = expSmoothFactor(5.2, safeDt);
    const kLook = expSmoothFactor(6.2, safeDt);

    const desiredCamX = clamp(px, -4.4, 4.4);
    const desiredCamY = py + 0.92;

    camera.position.x += (desiredCamX - camera.position.x) * kPos + shakeX;
    camera.position.y += (desiredCamY - camera.position.y) * kPos + shakeY;
    camera.position.z += (failZ - camera.position.z) * kPos;

    // 下部操作デッキと被らないよう注視点をわずかに下げ、画面中央やや上にキャラを映す
    camState.lookX += (px - camState.lookX) * kLook;
    camState.lookY += ((py + 0.22) - camState.lookY) * kLook;
    camState.lookZ += ((pz * 0.5) - camState.lookZ) * kLook;

    camera.lookAt(camState.lookX, camState.lookY, camState.lookZ);
    return;
  }

  // --------------------------------------------------------------------------
  // D) 通常プレイ ／ タイトル待機（高層タワー全層俯瞰＋安全クランプ付プレイヤー追従）
  // --------------------------------------------------------------------------
  const px = safeFinite(player.x, 0);
  const py = safeFinite(player.y, 0);
  const followY = clamp((py - stageMidY) * 0.025, -maxFollowWorld, maxFollowWorld);
  const targetY = idealCenterY + followY;

  const kY = expSmoothFactor(5.2, safeDt);
  const kZ = expSmoothFactor(5.5, safeDt);

  camState.currentY += (targetY - camState.currentY) * kY;

  const subtleX = px * 0.08;
  camState.lookX += (subtleX * 0.45 - camState.lookX) * kY;
  camState.lookY = camState.currentY;
  camState.lookZ = 0;

  camera.position.x += (subtleX - camera.position.x) * kY + shakeX;
  camera.position.y = camState.currentY + CAM_Y_OFFSET + shakeY;
  camera.position.z += (baseZ - camera.position.z) * kZ;
  camera.lookAt(camState.lookX, camState.lookY, camState.lookZ);
}

/* ============================================================================
 * 5. ゼロアロケーション 3D→2D 画面座標投影（フローティングスコア表示用）
 * ========================================================================== */

/**
 * 3D ワールド座標を現在の画面 CSS ピクセル座標へ投影する（事前確保 Vector3 再利用）
 * @param {number} wx ワールドX
 * @param {number} wy ワールドY
 * @param {number} wz ワールドZ（デフォルト 0.4）
 * @param {{x: number, y: number, visible: boolean}} [outObj] 再利用出力オブジェクト
 * @returns {{x: number, y: number, visible: boolean}}
 */
export function projectWorldToScreen(wx, wy, wz = 0.4, outObj = _defaultProjOut) {
  const out = outObj || _defaultProjOut;
  const camera = world3D.camera;
  if (!camera) {
    out.x = 0;
    out.y = 0;
    out.visible = false;
    return out;
  }

  const sx = safeFinite(wx, 0);
  const sy = safeFinite(wy, 0);
  const sz = safeFinite(wz, 0.4);

  _projVec.set(sx, sy + 0.78, sz);
  _projVec.project(camera);

  const vw = Math.max(1, safeFinite(viewportState.w, 390));
  const vh = Math.max(1, safeFinite(viewportState.h, 844));

  const px = (_projVec.x * 0.5 + 0.5) * vw;
  const py = (-_projVec.y * 0.5 + 0.5) * vh;

  out.x = clamp(safeFinite(px, vw * 0.5), 24, Math.max(24, vw - 24));
  out.y = clamp(safeFinite(py, vh * 0.5), 40, Math.max(40, vh - 40));
  out.visible = Number.isFinite(_projVec.z) && _projVec.z >= -1 && _projVec.z <= 1;
  return out;
}