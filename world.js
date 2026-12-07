/**
 * world.js
 * @version v1.11 (Full-Pool Particle Clear, Enhanced Loop Tint, 100m Center Ladder Collapse & Clear Hazard Cleanup - Phase 2)
 * @changes
 *   - clearParticles() を事前確保済み全 96 メッシュ配列 particleAllMeshes 走査へ修正し、ステージ遷移・リトライ・ワープ時の空中静止パーティクル残存（背景のシミ）およびプール目減りを根絶
 *   - LOOP_BG_TINTS を暗色 4 段階（L2 深ワイン / L3 深紫ネオン / L4 深紅 / L5+ 深ブロンズ金）へ調整し、liftHexBrightness(bgColor, 11) で L2〜L5 ビルシルエットへ均一コントラスト +11 を付与（L1 完全不変）
 *   - buildLadderGeometry() へ 100m 中央崩落はしご判定を追加し、collapsibleCenter 内の中央はしご 5 本を個別子横木付きで world3D.collapsibleSegments へ登録（全杭抜き時に中央床と同時崩落）
 *   - clearHazardsOnStageClear(collapseCenter = false) を追加・エクスポートし、クリア時の動的ハザード＆敵の一斉小粒子消滅および 100m 崩落時の中央木箱・中央アイテムの同時落下＆配列除去を実装
 *
 * Tier 2 機構モジュール：3Dワールド構築・ステージ切替・キャラクター管理・パーティクル＆エンティティ生成
 */

import {
  ROBOT_GLTF_URL,
  CAMERA_FOV,
  MAX_DPR,
  STAGE_WIDTH_HALF,
  STAGE_BEAM_THICKNESS,
  Z_LAYERS,
  getLoopDifficulty,
  safeFinite,
  clamp,
  lerp
} from './constants.js?v=1';

import {
  getFloorY,
  getLadderExtensionRatio,
  getElevatorPlatformY
} from './stages.js?v=1';

import {
  gameState,
  player,
  bossCtrl,
  stageRuntime,
  viewportState,
  entities,
  clearArrayInPlace,
  swapRemoveAt
} from './world_state.js?v=1';

import {
  THREE,
  getSharedGeometry,
  getSharedBoxGeo,
  getSharedCylinderGeo,
  getSharedStandardMat,
  getSharedBasicMat,
  disposeHierarchy,
  getParticleGeometry,
  getParticleMaterial,
  createBarrelMesh,
  createEnemyMesh,
  createFireballMesh,
  createEnergyCanMesh,
  createJackMesh,
  createRivetMesh,
  createCrateMesh,
  createPickupMesh,
  createFurnaceMesh,
  createGoalRingMesh,
  createPlayerAuraMesh,
  createFallbackRobot,
  tintRobotModel,
  AnimController
} from './materials.js?v=1';

import { GLTFLoader } from 'https://esm.sh/three@0.160.0/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'https://esm.sh/three@0.160.0/examples/jsm/environments/RoomEnvironment.js';
import * as SkeletonUtils from 'https://esm.sh/three@0.160.0/examples/jsm/utils/SkeletonUtils.js';

/* ============================================================================
 * 1. 共有 3D ワールド参照（単一オブジェクトへ集約・他モジュールから安全参照）
 * ========================================================================== */

export const world3D = {
  scene: null,
  camera: null,
  renderer: null,
  containerEl: null,
  dirLight: null,
  pmremGenerator: null,
  envRenderTarget: null,
  envTexture: null,

  /** ルートシーングループ */
  stageGroup: null,
  entityGroup: null,
  particleGroup: null,
  playerGroup: null,
  bossGroup: null,
  friendGroup: null,

  /** キャラクターアニメーション・オーラ参照 */
  playerAnim: null,
  bossAnim: null,
  friendAnim: null,
  playerAura: null,
  cachedGltf: null,

  /** ステージ動的ビジュアル参照（ステージ切替時に一括クリア） */
  goalRingMesh: null,
  furnaceFlames: [],
  conveyorVisuals: [],
  collapsibleSegments: [],
  rivetPlugMap: new Map()
};

let isWorldInitialized = false;
let contextLostCallback = null;
let contextRestoredCallback = null;

/** InstancedMesh 行列生成用の事前確保ダミーオブジェクト（ゼロアロケーション） */
const _instDummy = new THREE.Object3D();

/** シャドウマップ（1024x1024・範囲 20x22）の1テクセル刻み幅（影泳ぎ防止） */
const SHADOW_TEXEL_X = 20 / 1024;
const SHADOW_TEXEL_Y = 22 / 1024;

/** 周回別背景・霧・ビルシルエット用ダークティント（L1完全不変・L2〜L5暗色視認性維持＆色相差明確化） */
const LOOP_BG_TINTS = Object.freeze([
  null,
  Object.freeze({ target: 0x3d142a, mix: 0.48 }), // L2: 深ワインダーク
  Object.freeze({ target: 0x26124d, mix: 0.50 }), // L3: 深紫ネオンダーク
  Object.freeze({ target: 0x451020, mix: 0.50 }), // L4: 深紅ダーク
  Object.freeze({ target: 0x3b2c0d, mix: 0.52 })  // L5+: 深ブロンズ金ダーク
]);

/**
 * 周回数からティント段階インデックス（0:L1 〜 4:L5+）を算出
 * @param {number} loopNum
 * @returns {number}
 */
function getLoopTierIdx(loopNum) {
  return clamp(Math.floor(safeFinite(loopNum, 1)) - 1, 0, LOOP_BG_TINTS.length - 1);
}

/**
 * 基準背景色へ周回別のダークティントを純粋整数演算で適用（L1 は完全不変）
 * @param {number} baseHex
 * @param {number} loopNum
 * @returns {number}
 */
function resolveLoopTintedHex(baseHex, loopNum) {
  const tierIdx = getLoopTierIdx(loopNum);
  const tint = LOOP_BG_TINTS[tierIdx];
  if (!tint) return baseHex;

  const br = (baseHex >> 16) & 0xff;
  const bg = (baseHex >> 8) & 0xff;
  const bb = baseHex & 0xff;
  const tr = (tint.target >> 16) & 0xff;
  const tg = (tint.target >> 8) & 0xff;
  const tb = tint.target & 0xff;
  const m = tint.mix;

  const r = clamp(Math.round(br + (tr - br) * m), 0, 255);
  const g = clamp(Math.round(bg + (tg - bg) * m), 0, 255);
  const b = clamp(Math.round(bb + (tb - bb) * m), 0, 255);
  return (r << 16) | (g << 8) | b;
}

/**
 * 基準 RGB 値へ均一な明度オフセットを加算（L2〜L5 背景ビルシルエット用 +11 コントラスト）
 * @param {number} hex
 * @param {number} delta
 * @returns {number}
 */
function liftHexBrightness(hex, delta) {
  const d = Math.round(safeFinite(delta, 0));
  const r = clamp(((hex >> 16) & 0xff) + d, 0, 255);
  const g = clamp(((hex >> 8) & 0xff) + d, 0, 255);
  const b = clamp((hex & 0xff) + d, 0, 255);
  return (r << 16) | (g << 8) | b;
}

/* ============================================================================
 * 2. O(1) パーティクルメッシュプール（GCスパイク根絶・第5章 5.1 準拠）
 * ========================================================================== */

const MAX_PARTICLES = 96;
const particleFreeList = [];
const particleAllMeshes = [];

/**
 * 事前確保パーティクルメッシュプールを初期化（初回起動時のみ96メッシュ生成）
 */
function initParticlePool() {
  particleFreeList.length = 0;
  particleAllMeshes.length = 0;
  if (!world3D.particleGroup) return;

  const geo = getParticleGeometry();
  const defaultMat = getParticleMaterial(0xfbbf24);

  for (let i = 0; i < MAX_PARTICLES; i++) {
    const mesh = new THREE.Mesh(geo, defaultMat);
    mesh.visible = false;
    world3D.particleGroup.add(mesh);
    particleAllMeshes.push(mesh);
    particleFreeList.push(mesh);
  }
}

/**
 * 全 96 個の事前確保パーティクルメッシュを強制非表示化し空きプールを完全再構築（空中静止残留＆プールリーク根絶）
 */
export function clearParticles() {
  for (let i = 0; i < entities.particles.length; i++) {
    const p = entities.particles[i];
    if (p && typeof p === 'object' && 'mesh' in p) {
      p.mesh = null;
    }
  }
  entities.particles.length = 0;

  particleFreeList.length = 0;
  for (let i = 0; i < particleAllMeshes.length; i++) {
    const m = particleAllMeshes[i];
    if (!m) continue;
    m.visible = false;
    particleFreeList.push(m);
  }
}

/**
 * パーティクルを O(1) プールから放出（ゼロメッシュ新規生成）
 * @param {number} x
 * @param {number} y
 * @param {number} z
 * @param {number} colorHex
 * @param {number} count
 * @param {number} speed
 */
export function spawnParticles(x, y, z, colorHex, count = 12, speed = 5.0) {
  if (!world3D.particleGroup) return;
  const sx = safeFinite(x, 0);
  const sy = safeFinite(y, 0);
  const sz = safeFinite(z, 0);
  const spdBase = Math.max(0.5, safeFinite(speed, 5.0));
  const mat = getParticleMaterial(colorHex);
  const spawnNum = Math.min(Math.max(1, Math.floor(count)), particleFreeList.length);

  for (let i = 0; i < spawnNum; i++) {
    const mesh = particleFreeList.pop();
    if (!mesh) break;

    mesh.material = mat;
    mesh.position.set(sx, sy, sz);
    mesh.rotation.set(0, 0, 0);
    mesh.scale.setScalar(1);
    mesh.visible = true;

    const angle = Math.random() * Math.PI * 2;
    const spd = (0.35 + Math.random() * 0.85) * spdBase;
    const maxLife = 0.36 + Math.random() * 0.28;

    entities.particles.push({
      mesh,
      vx: Math.cos(angle) * spd,
      vy: Math.abs(Math.sin(angle)) * spd + 1.8,
      vz: (Math.random() - 0.5) * spd * 0.7,
      life: maxLife,
      maxLife
    });
  }
}

/**
 * 全パーティクルを固定/描画ステップで更新し、寿命切れを O(1) スワップ削除でプール返却
 * @param {number} dt 秒
 */
export function updateParticles(dt) {
  const safeDt = clamp(safeFinite(dt, 0), 0, 0.05);
  if (safeDt <= 0 || entities.particles.length === 0) return;

  for (let i = entities.particles.length - 1; i >= 0; i--) {
    const p = entities.particles[i];
    p.life -= safeDt;
    if (p.life <= 0) {
      if (p.mesh) {
        p.mesh.visible = false;
        particleFreeList.push(p.mesh);
      }
      swapRemoveAt(entities.particles, i);
      continue;
    }

    p.vy -= 16.0 * safeDt;
    const m = p.mesh;
    if (m) {
      m.position.x += p.vx * safeDt;
      m.position.y += p.vy * safeDt;
      m.position.z += p.vz * safeDt;
      m.rotation.x += safeDt * 9.0;
      m.rotation.y += safeDt * 7.0;
      const s = Math.max(0.02, p.life / p.maxLife);
      m.scale.setScalar(s);
    }
  }
}

/* ============================================================================
 * 3. Three.js シーン・ライティング・WebGLコンテキストロスト防護（第4章 4.1）
 * ========================================================================== */

/**
 * 環境マップ（RoomEnvironment）を安全に構築・適用（旧 WebGLRenderTarget も確実に dispose）
 */
function buildSceneEnvironment() {
  if (!world3D.renderer || !world3D.scene) return;
  try {
    if (world3D.envRenderTarget) {
      world3D.envRenderTarget.dispose();
      world3D.envRenderTarget = null;
      world3D.envTexture = null;
    } else if (world3D.envTexture) {
      world3D.envTexture.dispose();
      world3D.envTexture = null;
    }
    if (world3D.pmremGenerator) {
      world3D.pmremGenerator.dispose();
      world3D.pmremGenerator = null;
    }
    const pmrem = new THREE.PMREMGenerator(world3D.renderer);
    const roomEnv = new RoomEnvironment();
    const rt = pmrem.fromScene(roomEnv, 0.04);
    world3D.pmremGenerator = pmrem;
    world3D.envRenderTarget = rt;
    world3D.envTexture = rt.texture;
    world3D.scene.environment = rt.texture;
    roomEnv.dispose();
  } catch (err) {
    console.warn('[World] RoomEnvironment skipped:', err);
  }
}

/**
 * Three.js ワールドを一括初期化してコンテナへ Canvas をマウント
 * @param {HTMLElement} containerEl
 * @param {{onContextLost?: () => void, onContextRestored?: () => void}} callbacks
 * @returns {typeof world3D}
 */
export function initWorld(containerEl, callbacks = {}) {
  if (isWorldInitialized) return world3D;
  isWorldInitialized = true;

  world3D.containerEl = containerEl;
  contextLostCallback = typeof callbacks.onContextLost === 'function' ? callbacks.onContextLost : null;
  contextRestoredCallback = typeof callbacks.onContextRestored === 'function' ? callbacks.onContextRestored : null;

  const w = Math.max(1, viewportState.w || window.innerWidth || 390);
  const h = Math.max(1, viewportState.h || window.innerHeight || 844);
  const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0f172a);
  scene.fog = new THREE.Fog(0x0f172a, 38, 92);

  const camera = new THREE.PerspectiveCamera(CAMERA_FOV, w / Math.max(1, h), 0.1, 160);
  camera.position.set(0, 8.6, 30);
  camera.lookAt(0, 7.45, 0);

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: 'high-performance',
    alpha: false
  });
  renderer.setPixelRatio(dpr);
  renderer.setSize(w, h, false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.id = 'game-canvas';

  if (containerEl) {
    containerEl.innerHTML = '';
    containerEl.appendChild(renderer.domElement);
  }

  // ライティング（金属装甲・鉄骨・ヒロインが見映えする3点構成）
  const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 1.38);
  scene.add(hemiLight);

  const dirLight = new THREE.DirectionalLight(0xffffff, 2.15);
  dirLight.position.set(10, 24, 16);
  dirLight.castShadow = true;
  dirLight.shadow.mapSize.set(1024, 1024);
  // プレイヤー周辺追従シャドウカメラ範囲（第5章 5.3 準拠）
  dirLight.shadow.camera.left = -10;
  dirLight.shadow.camera.right = 10;
  dirLight.shadow.camera.top = 12;
  dirLight.shadow.camera.bottom = -10;
  dirLight.shadow.camera.near = 2;
  dirLight.shadow.camera.far = 52;
  dirLight.shadow.bias = -0.0005;
  scene.add(dirLight);
  scene.add(dirLight.target);

  const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.9);
  rimLight.position.set(-10, 14, -10);
  scene.add(rimLight);

  // 構造グループ生成
  const stageGroup = new THREE.Group();
  const entityGroup = new THREE.Group();
  const particleGroup = new THREE.Group();
  const playerGroup = new THREE.Group();
  const bossGroup = new THREE.Group();
  const friendGroup = new THREE.Group();

  scene.add(stageGroup);
  scene.add(entityGroup);
  scene.add(particleGroup);
  scene.add(playerGroup);
  scene.add(bossGroup);
  scene.add(friendGroup);

  world3D.scene = scene;
  world3D.camera = camera;
  world3D.renderer = renderer;
  world3D.dirLight = dirLight;
  world3D.stageGroup = stageGroup;
  world3D.entityGroup = entityGroup;
  world3D.particleGroup = particleGroup;
  world3D.playerGroup = playerGroup;
  world3D.bossGroup = bossGroup;
  world3D.friendGroup = friendGroup;

  buildSceneEnvironment();
  initParticlePool();

  // WebGL コンテキストロスト防護（第4章 4.1：iOS バックグラウンド復帰時の黒画面対策）
  const canvasEl = renderer.domElement;
  canvasEl.addEventListener('webglcontextlost', (e) => {
    if (e && typeof e.preventDefault === 'function') {
      e.preventDefault();
    }
    gameState.isContextLost = true;
    console.warn('[World] WebGL context lost detected.');
    if (contextLostCallback) contextLostCallback();
  }, false);

  canvasEl.addEventListener('webglcontextrestored', () => {
    gameState.isContextLost = false;
    console.info('[World] WebGL context restored. Rebuilding environment.');
    buildSceneEnvironment();
    if (contextRestoredCallback) {
      contextRestoredCallback();
    } else if (stageRuntime.stageDef) {
      rebuildStageAfterContextRestore();
    }
  }, false);

  return world3D;
}

/**
 * DirectionalLight のシャドウカメラをプレイヤー周辺へ毎フレーム追従させる（第5章 5.3）
 * テクセル幅単位へスナップ丸めすることで移動時のシャドウ輪郭震えを防止
 */
export function updateShadowCameraFollow() {
  const light = world3D.dirLight;
  if (!light) return;
  const rawPx = clamp(safeFinite(player.x, 0), -4.0, 4.0);
  const rawPy = clamp(safeFinite(player.y, 4.0), 1.0, 14.5);
  const px = Math.round(rawPx / SHADOW_TEXEL_X) * SHADOW_TEXEL_X;
  const py = Math.round(rawPy / SHADOW_TEXEL_Y) * SHADOW_TEXEL_Y;
  light.position.set(px + 9.0, py + 14.0, 16.0);
  light.target.position.set(px, py, 0);
  light.target.updateMatrixWorld();
}

/**
 * 1フレーム分の 3D シーン描画を実行（コンテキストロスト時は安全スキップ）
 */
export function renderScene() {
  if (gameState.isContextLost) return;
  if (!world3D.renderer || !world3D.scene || !world3D.camera) return;
  try {
    world3D.renderer.render(world3D.scene, world3D.camera);
  } catch (err) {
    console.warn('[World] Render error:', err);
  }
}

/* ============================================================================
 * 4. 3D キャラクター構築 ＆ 非同期 GLTF ロード（8.5秒タイムアウト保証）
 * ========================================================================== */

/**
 * プレイヤー・巨大赤ボス・桜ピンクヒロインの 3D モデルを構築
 * @param {object|null} gltf
 */
export function setupCharactersFromGltf(gltf) {
  if (!world3D.playerGroup || !world3D.bossGroup || !world3D.friendGroup) return;

  // 旧ミキサー＆非共有リソースの確実解放
  if (world3D.playerAnim) { world3D.playerAnim.dispose(); world3D.playerAnim = null; }
  if (world3D.bossAnim) { world3D.bossAnim.dispose(); world3D.bossAnim = null; }
  if (world3D.friendAnim) { world3D.friendAnim.dispose(); world3D.friendAnim = null; }

  disposeHierarchy(world3D.playerGroup);
  disposeHierarchy(world3D.bossGroup);
  disposeHierarchy(world3D.friendGroup);
  world3D.playerGroup.clear();
  world3D.bossGroup.clear();
  world3D.friendGroup.clear();

  world3D.cachedGltf = gltf || null;

  if (gltf && gltf.scene) {
    // robo_model.glb の Root_Scene に焼き込まれた 0.35 倍スケールを (1, 1, 1) へ正規化
    const rootSceneNode = gltf.scene.getObjectByName('Root_Scene');
    if (rootSceneNode) {
      rootSceneNode.scale.set(1, 1, 1);
      gltf.scene.updateMatrixWorld(true);
    }

    // 1) プレイヤー（イエローロボット）
    const pModel = SkeletonUtils.clone(gltf.scene);
    pModel.scale.setScalar(0.25);
    pModel.traverse((c) => {
      if (c.isMesh) {
        c.castShadow = true;
        c.receiveShadow = true;
      }
    });
    world3D.playerGroup.add(pModel);
    world3D.playerAnim = new AnimController(pModel, gltf.animations || []);
    world3D.playerAnim.play('Idle', { force: true });

    // 2) 巨大赤ボス
    const bModel = SkeletonUtils.clone(gltf.scene);
    bModel.scale.setScalar(0.54);
    tintRobotModel(bModel, { mode: 'boss' });
    world3D.bossGroup.add(bModel);
    world3D.bossAnim = new AnimController(bModel, gltf.animations || []);
    world3D.bossAnim.play('Idle', { force: true });

    // 3) 桜ピンク×パールホワイト ヒロインロボット
    const fModel = SkeletonUtils.clone(gltf.scene);
    fModel.scale.setScalar(0.23);
    tintRobotModel(fModel, { mode: 'heroine' });
    world3D.friendGroup.add(fModel);
    world3D.friendAnim = new AnimController(fModel, gltf.animations || []);
    world3D.friendAnim.play('Wave', { force: true });
  } else {
    // フォールバックモデル（通信断・タイムアウト時も完全動作）
    const pFb = createFallbackRobot(0xf59e0b, 0xfef3c7);
    pFb.scale.setScalar(0.27);
    world3D.playerGroup.add(pFb);

    const bFb = createFallbackRobot(0xdc2626, 0x334155);
    bFb.scale.setScalar(0.54);
    world3D.bossGroup.add(bFb);

    const fFb = createFallbackRobot(0xf9a8d4, 0xfff1f5);
    fFb.scale.setScalar(0.25);
    world3D.friendGroup.add(fFb);
  }

  // ハイパー電池オーラをプレイヤーへ装着
  const aura = createPlayerAuraMesh();
  world3D.playerAura = aura;
  world3D.playerGroup.add(aura);
}

/**
 * GLTF ロボットモデルを非同期ロード（8.5秒タイムアウト＋フォールバック完全保護）
 * @param {(usedFallback: boolean) => void} onComplete
 */
export function loadRobotCharacters(onComplete) {
  let finished = false;
  const finishOnce = (gltf, usedFallback) => {
    if (finished) return;
    finished = true;
    window.clearTimeout(fallbackTimer);
    setupCharactersFromGltf(gltf);
    if (typeof onComplete === 'function') {
      onComplete(usedFallback);
    }
  };

  const fallbackTimer = window.setTimeout(() => {
    console.warn('[World] GLTF load timeout, using fallback robot.');
    finishOnce(null, true);
  }, 8500);

  try {
    const loader = new GLTFLoader();
    loader.load(
      ROBOT_GLTF_URL,
      (gltf) => finishOnce(gltf, false),
      undefined,
      (err) => {
        console.warn('[World] GLTF load failed, using fallback robot:', err);
        finishOnce(null, true);
      }
    );
  } catch (err) {
    console.warn('[World] GLTF loader exception, using fallback robot:', err);
    finishOnce(null, true);
  }
}

/**
 * 3体キャラクターのアニメーションミキサーを更新
 * @param {number} dt 秒
 */
export function updateCharacterAnimations(dt) {
  const safeDt = clamp(safeFinite(dt, 0), 0, 0.05);
  if (world3D.playerAnim) world3D.playerAnim.update(safeDt);
  if (world3D.bossAnim) world3D.bossAnim.update(safeDt);
  if (world3D.friendAnim) world3D.friendAnim.update(safeDt);
}

/**
 * ステージ初期配置へプレイヤー・ボス・ヒロインの3Dトランスフォームを即時同期（6層 Z レーン統一）
 * @param {object} stageDef
 */
export function syncInitialCharacterTransforms(stageDef) {
  if (!stageDef) return;
  if (world3D.playerGroup) {
    world3D.playerGroup.visible = true;
    world3D.playerGroup.position.set(player.x, player.y, safeFinite(player.z, Z_LAYERS.PLAYER));
    world3D.playerGroup.rotation.set(0, player.facing > 0 ? Math.PI / 2 : -Math.PI / 2, 0);
  }
  if (world3D.playerAura) {
    world3D.playerAura.visible = false;
  }

  if (world3D.bossGroup) {
    world3D.bossGroup.visible = true;
    world3D.bossGroup.position.set(bossCtrl.x, bossCtrl.y, safeFinite(bossCtrl.z, Z_LAYERS.BOSS));
    world3D.bossGroup.rotation.set(0, bossCtrl.rotY, 0);
  }

  if (world3D.friendGroup && stageDef.heroine) {
    world3D.friendGroup.visible = true;
    world3D.friendGroup.position.set(stageDef.heroine.x, stageDef.heroine.y, Z_LAYERS.HEROINE);
    world3D.friendGroup.rotation.set(0, -0.30, 0);
  }

  if (world3D.playerAnim) world3D.playerAnim.play('Idle', { force: true });
  if (world3D.friendAnim) world3D.friendAnim.play('Wave', { force: true });
  if (world3D.bossAnim) {
    const bossInitAnim = bossCtrl.mode === 'patrol_boss' || bossCtrl.mode === 'rivet_boss' ? 'Walking' : 'Idle';
    world3D.bossAnim.play(bossInitAnim, { force: true });
  }
}

/* ============================================================================
 * 5. 高層4ステージ 3D ジオメトリ動的構築 ＆ 安全破棄
 * ========================================================================== */

/**
 * 単一の鉄骨ビーム区間メッシュを生成して親グループへ追加
 * @param {THREE.Group} parent
 * @param {number} x0
 * @param {number} x1
 * @param {number} y0
 * @param {number} y1
 * @param {number} colorHex
 * @param {boolean} isGoalFloor
 * @param {boolean} isConveyor
 * @param {Array<number>|null} [staticStrutCollector=null] 静的トラス用 InstancedMesh 収集バッファ（null 時は子メッシュ生成）
 * @returns {THREE.Group}
 */
function buildBeamSegment(parent, x0, x1, y0, y1, colorHex, isGoalFloor, isConveyor, staticStrutCollector = null) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.max(0.05, Math.hypot(dx, dy));
  const angle = Math.atan2(dy, dx);
  const cx = (x0 + x1) * 0.5;
  const cy = (y0 + y1) * 0.5;
  const halfBeam = STAGE_BEAM_THICKNESS * 0.5;

  const beamGroup = new THREE.Group();
  beamGroup.position.set(cx, cy - halfBeam, 0);
  beamGroup.rotation.z = angle;

  const beamMat = getSharedStandardMat(`beam_${colorHex}`, {
    color: colorHex,
    roughness: 0.42,
    metalness: 0.35
  });
  const trimColor = isGoalFloor ? 0xfef3c7 : (isConveyor ? 0xbae6fd : 0xfda4af);
  const trimMat = getSharedStandardMat(`trim_${trimColor}`, {
    color: trimColor,
    roughness: 0.3,
    metalness: 0.5
  });

  // メイン鉄骨デッキ
  const deck = new THREE.Mesh(getSharedBoxGeo(len, STAGE_BEAM_THICKNESS, 1.78), beamMat);
  deck.castShadow = true;
  deck.receiveShadow = true;
  beamGroup.add(deck);

  // 上部エッジの明るい視認ライン
  const topStrip = new THREE.Mesh(getSharedBoxGeo(len, 0.055, 1.84), trimMat);
  topStrip.position.y = halfBeam - 0.015;
  beamGroup.add(topStrip);

  // 前面の斜めトラス飾り（静的フロアは InstancedMesh 収集、動的崩落／プラグ区間は個別子メッシュ）
  const segCount = Math.max(2, Math.floor(len / 1.05));
  if (staticStrutCollector) {
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    for (let s = 0; s < segCount; s++) {
      const sx = -len * 0.5 + (s + 0.5) * (len / segCount);
      const wx = cx + sx * cosA;
      const wy = (cy - halfBeam) + sx * sinA;
      const rz = angle + (s % 2 === 0 ? 0.55 : -0.55);
      staticStrutCollector.push(wx, wy, 0.90, rz);
    }
  } else {
    const strutGeo = getSharedBoxGeo(0.095, 0.24, 0.095);
    const strutMat = getSharedStandardMat('beam_strut_dark', { color: 0x0f172a, metalness: 0.6, roughness: 0.4 });
    for (let s = 0; s < segCount; s++) {
      const sx = -len * 0.5 + (s + 0.5) * (len / segCount);
      const strut = new THREE.Mesh(strutGeo, strutMat);
      strut.position.set(sx, 0, 0.90);
      strut.rotation.z = s % 2 === 0 ? 0.55 : -0.55;
      beamGroup.add(strut);
    }
  }

  parent.add(beamGroup);
  return beamGroup;
}

/**
 * 100m ステージ用のフロア分割構築（抜いた杭の場所が本物の穴になり、中央が崩落可能）
 * ※崩落・杭プラグ消失時のトラス空中残留を防ぐため InstancedMesh 対象外とする
 * @param {object} fl
 * @param {Array<object>} stageRivets
 */
function buildRivetCapableFloor(fl, stageRivets) {
  const floorRivets = [];
  for (let i = 0; i < stageRivets.length; i++) {
    if (stageRivets[i].floorIdx === fl.id) {
      floorRivets.push(stageRivets[i]);
    }
  }
  floorRivets.sort((a, b) => a.x - b.x);

  const center = fl.collapsibleCenter;
  const cuts = [fl.xMin];
  for (let i = 0; i < floorRivets.length; i++) {
    const r = floorRivets[i];
    cuts.push(r.x - r.holeHalfWidth, r.x + r.holeHalfWidth);
  }
  if (center) {
    cuts.push(center.xMin, center.xMax);
  }
  cuts.push(fl.xMax);

  // 昇順ソート＆近接重複統合
  cuts.sort((a, b) => a - b);
  const uniq = [cuts[0]];
  for (let i = 1; i < cuts.length; i++) {
    if (cuts[i] - uniq[uniq.length - 1] > 0.02) {
      uniq.push(cuts[i]);
    }
  }

  for (let i = 0; i < uniq.length - 1; i++) {
    const segMin = uniq[i];
    const segMax = uniq[i + 1];
    const segMid = (segMin + segMax) * 0.5;
    const y0 = getFloorY(fl, segMin);
    const y1 = getFloorY(fl, segMax);

    // 杭プラグ区間か判定
    let matchedRivet = null;
    for (let rIdx = 0; rIdx < floorRivets.length; rIdx++) {
      const r = floorRivets[rIdx];
      if (Math.abs(segMid - r.x) < r.holeHalfWidth * 0.9) {
        matchedRivet = r;
        break;
      }
    }

    if (matchedRivet) {
      // 杭が刺さっている間および遅延崩落中に床を埋めるプラグメッシュ
      const plugGroup = buildBeamSegment(
        world3D.stageGroup,
        segMin,
        segMax,
        y0,
        y1,
        0xfde047,
        false,
        false,
        null
      );
      plugGroup.userData.baseY = plugGroup.position.y;
      world3D.rivetPlugMap.set(matchedRivet.id, plugGroup);
      continue;
    }

    // 中央崩落区間か判定
    const isCenter = Boolean(center && segMid > center.xMin + 0.02 && segMid < center.xMax - 0.02);
    const segGroup = buildBeamSegment(
      world3D.stageGroup,
      segMin,
      segMax,
      y0,
      y1,
      fl.color,
      false,
      false,
      null
    );
    if (isCenter) {
      world3D.collapsibleSegments.push({
        group: segGroup,
        baseY: segGroup.position.y,
        vy: 0,
        rotSpeed: (Math.random() - 0.5) * 2.4,
        falling: false
      });
    }
  }
}

/**
 * 50m コンベアフロアの移動マーカー帯を構築
 * @param {object} fl
 */
function buildConveyorVisualStrip(fl) {
  const chevrons = [];
  const count = 9;
  const span = fl.xMax - fl.xMin - 0.8;
  const markerGeo = getSharedBoxGeo(0.28, 0.06, 1.48);
  const normalMat = getSharedBasicMat('conveyor_slat_cyan', { color: 0x7dd3fc });
  const warnMat = getSharedBasicMat('conveyor_slat_warn', { color: 0xfacc15 });

  for (let i = 0; i < count; i++) {
    const mesh = new THREE.Mesh(markerGeo, normalMat);
    const startX = fl.xMin + 0.4 + (i / count) * span;
    mesh.position.set(startX, fl.yLeft + 0.015, 0);
    world3D.stageGroup.add(mesh);
    chevrons.push(mesh);
  }

  world3D.conveyorVisuals.push({
    floorIdx: fl.id,
    xMin: fl.xMin + 0.35,
    xMax: fl.xMax - 0.35,
    y: fl.yLeft + 0.015,
    chevrons,
    normalMat,
    warnMat
  });
}

/**
 * 50m 電動伸縮はしごの接続状態（ratio >= 0.90）に応じた発光／暗色マテリアルを同期
 * @param {object} rl stageRuntime.retractableLadders エントリ
 * @param {boolean} isConnected
 */
function syncRetractableLadderVisualState(rl, isConnected) {
  if (!rl || rl.isConnected === isConnected) return;
  rl.isConnected = isConnected;

  const railMat = isConnected ? rl.railMatOn : rl.railMatOff;
  const rungMat = isConnected ? rl.rungMatOn : rl.rungMatOff;

  if (rl.railMeshes) {
    for (let i = 0; i < rl.railMeshes.length; i++) {
      rl.railMeshes[i].material = railMat;
    }
  }
  if (rl.rungMeshes) {
    for (let i = 0; i < rl.rungMeshes.length; i++) {
      rl.rungMeshes[i].material = rungMat;
    }
  }
}

/**
 * 固定はしご・50m 電動伸縮はしご・100m 中央崩落はしごの 3D ジオメトリを構築
 * @param {object} lad
 * @param {number} ladIndex
 * @param {Array<number>|null} [fixedRungCollector=null] 固定はしご横木用 InstancedMesh 収集バッファ
 * @param {boolean} [isCollapsible=false] 100m 中央崩落に連動落下するはしごの場合 true
 */
function buildLadderGeometry(lad, ladIndex, fixedRungCollector = null, isCollapsible = false) {
  const h = Math.max(0.5, lad.yTop - lad.yBottom);
  const isRetract = Boolean(lad.retractable);

  const railMatOn = isRetract
    ? getSharedStandardMat('ladder_retract_rail_on', {
        color: 0xfacc15,
        emissive: 0xeab308,
        emissiveIntensity: 0.62,
        metalness: 0.55,
        roughness: 0.26
      })
    : getSharedStandardMat('ladder_rail', {
        color: 0x38bdf8,
        emissive: 0x0284c7,
        emissiveIntensity: 0.25,
        metalness: 0.5,
        roughness: 0.3
      });

  const rungMatOn = isRetract
    ? getSharedStandardMat('ladder_retract_rung_on', {
        color: 0xfef08a,
        emissive: 0xfacc15,
        emissiveIntensity: 0.42,
        metalness: 0.45,
        roughness: 0.28
      })
    : getSharedStandardMat('ladder_rung', { color: 0xe0f2fe, metalness: 0.4, roughness: 0.35 });

  const ladRoot = new THREE.Group();
  ladRoot.position.set(lad.x, lad.yBottom, 1.02);

  if (!isRetract) {
    // 固定はしご（100m 中央崩落はしごは横木を個別子メッシュ化し同時落下させる）
    const railGeo = getSharedCylinderGeo(0.048, 0.048, h + 0.14, 8);
    [-0.27, 0.27].forEach((rx) => {
      const rail = new THREE.Mesh(railGeo, railMatOn);
      rail.position.set(rx, h * 0.5, 0);
      ladRoot.add(rail);
    });

    const rungCount = Math.max(4, Math.floor(h / 0.38));
    if (fixedRungCollector && !isCollapsible) {
      for (let r = 0; r < rungCount; r++) {
        const ry = 0.20 + (r / rungCount) * (h - 0.26);
        fixedRungCollector.push(lad.x, lad.yBottom + ry, 1.02);
      }
    } else {
      const rungGeo = getSharedGeometry('ladder_rung_cyl', () => {
        const g = new THREE.CylinderGeometry(0.036, 0.036, 0.56, 8);
        g.rotateZ(Math.PI / 2);
        return g;
      });
      for (let r = 0; r < rungCount; r++) {
        const ry = 0.20 + (r / rungCount) * (h - 0.26);
        const rung = new THREE.Mesh(rungGeo, rungMatOn);
        rung.position.set(0, ry, 0);
        ladRoot.add(rung);
      }
    }
    world3D.stageGroup.add(ladRoot);

    if (isCollapsible) {
      world3D.collapsibleSegments.push({
        group: ladRoot,
        baseY: ladRoot.position.y,
        vy: 0,
        rotSpeed: (Math.random() - 0.5) * 2.0,
        falling: false
      });
    }
  } else {
    // 50m 電動伸縮はしご：2段構造（下部固定 52%・上部可動 54%・重なり 6%）＋接続状態発光切替
    const railMatOff = getSharedStandardMat('ladder_retract_rail_off', {
      color: 0x78716c,
      emissive: 0x000000,
      emissiveIntensity: 0.0,
      metalness: 0.45,
      roughness: 0.52
    });
    const rungMatOff = getSharedStandardMat('ladder_retract_rung_off', {
      color: 0x94a3b8,
      emissive: 0x000000,
      emissiveIntensity: 0.0,
      metalness: 0.35,
      roughness: 0.55
    });

    const lowerH = h * 0.52;
    const upperH = h * 0.54;
    const railMeshes = [];
    const rungMeshes = [];

    const lowerRailGeo = getSharedCylinderGeo(0.054, 0.054, lowerH, 8);
    [-0.29, 0.29].forEach((rx) => {
      const rail = new THREE.Mesh(lowerRailGeo, railMatOn);
      rail.position.set(rx, lowerH * 0.5, 0);
      ladRoot.add(rail);
      railMeshes.push(rail);
    });

    const rungGeo = getSharedGeometry('ladder_rung_cyl', () => {
      const g = new THREE.CylinderGeometry(0.036, 0.036, 0.56, 8);
      g.rotateZ(Math.PI / 2);
      return g;
    });
    const lowerRungs = Math.max(2, Math.floor(lowerH / 0.38));
    for (let r = 0; r < lowerRungs; r++) {
      const rung = new THREE.Mesh(rungGeo, rungMatOn);
      rung.position.set(0, 0.18 + (r / lowerRungs) * (lowerH - 0.22), 0);
      ladRoot.add(rung);
      rungMeshes.push(rung);
    }

    // 上部スライド可動部
    const slideGroup = new THREE.Group();
    const upperRailGeo = getSharedCylinderGeo(0.044, 0.044, upperH, 8);
    [-0.25, 0.25].forEach((rx) => {
      const rail = new THREE.Mesh(upperRailGeo, railMatOn);
      rail.position.set(rx, upperH * 0.5, 0);
      slideGroup.add(rail);
      railMeshes.push(rail);
    });

    const upperRungs = Math.max(3, Math.floor(upperH / 0.38));
    for (let r = 0; r < upperRungs; r++) {
      const rung = new THREE.Mesh(rungGeo, rungMatOn);
      rung.position.set(0, 0.18 + (r / upperRungs) * (upperH - 0.22), 0);
      slideGroup.add(rung);
      rungMeshes.push(rung);
    }

    ladRoot.add(slideGroup);
    world3D.stageGroup.add(ladRoot);

    stageRuntime.retractableLadders.push({
      ladderIndex: ladIndex,
      ladder: lad,
      slideGroup,
      minSlideY: 0,
      maxSlideY: h - upperH,
      ratio: 1.0,
      isConnected: null,
      railMeshes,
      rungMeshes,
      railMatOn,
      railMatOff,
      rungMatOn,
      rungMatOff
    });
  }
}

/**
 * 25m / 50m / 75m 巨体ボス拉致演出専用の 2 本脱出ハシゴ（装飾のみ・奥 z = -0.48・鋼鉄ブルーグレー）を構築
 * ※プレイ用はしご（ladders）とは完全分離し、横木は専用 InstancedMesh 1 個へ一括バッチ
 * @param {Array<object>} escapeLadders
 */
function buildEscapeLadders(escapeLadders) {
  if (!Array.isArray(escapeLadders) || escapeLadders.length === 0) return;

  const railMat = getSharedStandardMat('escape_ladder_rail_steel', {
    color: 0x475569,
    metalness: 0.58,
    roughness: 0.44
  });
  const rungMat = getSharedStandardMat('escape_ladder_rung_steel', {
    color: 0x64748b,
    metalness: 0.48,
    roughness: 0.48
  });

  const rungPositions = [];
  let rungWidthRef = 0.48;

  for (let i = 0; i < escapeLadders.length; i++) {
    const el = escapeLadders[i];
    const h = Math.max(2.0, safeFinite(el.height, 7.5));
    const z = safeFinite(el.z, -0.48);
    const spacing = safeFinite(el.spacing, 0.36);
    const width = safeFinite(el.width, 0.48);
    const halfW = width * 0.5;
    rungWidthRef = width;

    const railGeo = getSharedCylinderGeo(0.044, 0.044, h, 8);
    const rungCount = Math.max(8, Math.floor(h / 0.42));
    const subCenterOffsets = [-spacing, spacing];

    for (let s = 0; s < subCenterOffsets.length; s++) {
      const subX = el.centerX + subCenterOffsets[s];
      [-halfW, halfW].forEach((rx) => {
        const rail = new THREE.Mesh(railGeo, railMat);
        rail.position.set(subX + rx, el.yBottom + h * 0.5, z);
        world3D.stageGroup.add(rail);
      });

      for (let r = 0; r < rungCount; r++) {
        const ry = el.yBottom + 0.24 + (r / rungCount) * (h - 0.34);
        rungPositions.push(subX, ry, z);
      }
    }
  }

  if (rungPositions.length > 0) {
    const rungCount = rungPositions.length / 3;
    const rungLen = rungWidthRef + 0.04;
    const rungGeo = getSharedGeometry(`escape_ladder_rung_${Math.round(rungLen * 1000)}`, () => {
      const g = new THREE.CylinderGeometry(0.032, 0.032, rungLen, 8);
      g.rotateZ(Math.PI / 2);
      return g;
    });
    const rungInst = new THREE.InstancedMesh(rungGeo, rungMat, rungCount);
    rungInst.frustumCulled = false;
    _instDummy.rotation.set(0, 0, 0);
    _instDummy.scale.set(1, 1, 1);
    for (let idx = 0; idx < rungCount; idx++) {
      const base = idx * 3;
      _instDummy.position.set(rungPositions[base], rungPositions[base + 1], rungPositions[base + 2]);
      _instDummy.updateMatrix();
      rungInst.setMatrixAt(idx, _instDummy.matrix);
    }
    rungInst.instanceMatrix.needsUpdate = true;
    world3D.stageGroup.add(rungInst);
  }
}

/**
 * 75m 循環エレベーターのガイドシャフトと各リフト台を構築
 * @param {object} shaft
 */
function buildElevatorShaft(shaft) {
  const span = Math.max(1.0, shaft.yMax - shaft.yMin);
  const midY = (shaft.yMin + shaft.yMax) * 0.5;

  // 縦ガイドレール 2本（奥側）
  const guideMat = getSharedStandardMat('elev_guide_rail', {
    color: 0x475569,
    metalness: 0.7,
    roughness: 0.35
  });
  const guideGeo = getSharedCylinderGeo(0.045, 0.045, span + 0.4, 8);
  [-0.42, 0.42].forEach((gx) => {
    const rail = new THREE.Mesh(guideGeo, guideMat);
    rail.position.set(shaft.x + gx, midY, -0.45);
    world3D.stageGroup.add(rail);
  });

  // 上下プーリー（循環滑車）
  const pulleyGeo = getSharedCylinderGeo(0.24, 0.24, 0.22, 12);
  const pulleyMat = getSharedStandardMat(`elev_pulley_${shaft.color}`, {
    color: shaft.color,
    emissive: shaft.color,
    emissiveIntensity: 0.3,
    metalness: 0.6,
    roughness: 0.3
  });
  [shaft.yMin, shaft.yMax].forEach((py) => {
    const p = new THREE.Mesh(pulleyGeo, pulleyMat);
    p.rotation.x = Math.PI / 2;
    p.position.set(shaft.x, py, -0.45);
    world3D.stageGroup.add(p);
  });

  // 循環する昇降プラットフォーム群
  const platGeo = getSharedBoxGeo(shaft.width, 0.26, 1.56);
  const platMat = getSharedStandardMat(`elev_plat_${shaft.color}`, {
    color: shaft.color,
    emissive: shaft.color,
    emissiveIntensity: 0.28,
    metalness: 0.5,
    roughness: 0.3
  });
  const trimGeo = getSharedBoxGeo(shaft.width + 0.04, 0.05, 1.60);
  const trimMat = getSharedStandardMat('elev_plat_trim', { color: 0xf8fafc, roughness: 0.3 });

  for (let i = 0; i < shaft.platformCount; i++) {
    const pGroup = new THREE.Group();
    const deck = new THREE.Mesh(platGeo, platMat);
    deck.position.y = -0.13;
    deck.castShadow = true;
    deck.receiveShadow = true;
    pGroup.add(deck);

    const trim = new THREE.Mesh(trimGeo, trimMat);
    trim.position.y = -0.01;
    pGroup.add(trim);

    const initY = getElevatorPlatformY(shaft, i, 0, 1.0);
    pGroup.position.set(shaft.x, initY, 0);
    world3D.stageGroup.add(pGroup);

    stageRuntime.elevatorPlatforms.push({
      shaftId: shaft.id,
      shaft,
      platformIndex: i,
      x: shaft.x,
      width: shaft.width,
      halfWidth: shaft.width * 0.5,
      y: initY,
      prevY: initY,
      mesh: pGroup
    });
  }
}

/**
 * 既存のステージ地形・エンティティ・パーティクルの 3D メッシュをすべて安全解放
 */
export function clearStageWorld() {
  clearParticles();

  if (world3D.entityGroup) {
    disposeHierarchy(world3D.entityGroup);
    world3D.entityGroup.clear();
  }
  if (world3D.stageGroup) {
    disposeHierarchy(world3D.stageGroup);
    world3D.stageGroup.clear();
  }

  for (let i = 0; i < stageRuntime.retractableLadders.length; i++) {
    const rl = stageRuntime.retractableLadders[i];
    if (rl) {
      rl.slideGroup = null;
      rl.railMeshes = null;
      rl.rungMeshes = null;
      rl.ladder = null;
    }
  }

  world3D.goalRingMesh = null;
  world3D.furnaceFlames.length = 0;
  world3D.conveyorVisuals.length = 0;
  world3D.collapsibleSegments.length = 0;
  world3D.rivetPlugMap.clear();
  stageRuntime.retractableLadders.length = 0;
  stageRuntime.elevatorPlatforms.length = 0;
}

/**
 * 指定ステージ定義から高層 3D 地形をまるごと動的構築
 * @param {object} stageDef
 */
export function buildStageWorld(stageDef) {
  if (!stageDef || !world3D.stageGroup || !world3D.scene) return;

  clearStageWorld();

  // ステージ別テーマ背景色＆霧色同期（L1完全不変・L2〜L5暗色ダークティント適用）
  const loopNum = safeFinite(gameState.loop, 1);
  const tierIdx = getLoopTierIdx(loopNum);
  const bgColor = resolveLoopTintedHex(stageDef.themeBg || 0x0f172a, loopNum);
  world3D.scene.background.setHex(bgColor);
  if (world3D.scene.fog) {
    world3D.scene.fog.color.setHex(bgColor);
  }

  // 静的 InstancedMesh 用収集バッファ
  const staticStrutTransforms = [];
  const stepBuckets = new Map();
  const fixedRungPositions = [];

  // 1) ベース土台（75m は奈落を見せるため左右端下のみ配置）
  const baseMat = getSharedStandardMat('stage_base_mat', {
    color: 0x1e293b,
    roughness: 0.85,
    metalness: 0.25
  });
  if (stageDef.hasAbyss) {
    const leftBase = new THREE.Mesh(getSharedBoxGeo(3.1, 1.4, 3.2), baseMat);
    leftBase.position.set(-4.35, -0.78, 0);
    leftBase.receiveShadow = true;
    world3D.stageGroup.add(leftBase);

    const rightBase = new THREE.Mesh(getSharedBoxGeo(3.1, 1.4, 3.2), baseMat);
    rightBase.position.set(4.35, -0.38, 0);
    rightBase.receiveShadow = true;
    world3D.stageGroup.add(rightBase);
  } else {
    const base = new THREE.Mesh(getSharedBoxGeo(12.2, 1.2, 3.4), baseMat);
    base.position.set(0, -0.68, 0);
    base.receiveShadow = true;
    world3D.stageGroup.add(base);
  }

  // 2) 左右メインタワー支柱（高層 Y=16.7 まで貫通・25m最上階15.65対応）
  const pillarGeo = getSharedBoxGeo(0.42, 17.2, 0.42);
  const pillarMat = getSharedStandardMat(`pillar_${stageDef.pillarColor || 0x334155}`, {
    color: stageDef.pillarColor || 0x334155,
    metalness: 0.6,
    roughness: 0.4
  });
  const pillarX = STAGE_WIDTH_HALF + 0.22;
  [-pillarX, pillarX].forEach((px) => {
    [-0.90, 0.90].forEach((pz) => {
      const p = new THREE.Mesh(pillarGeo, pillarMat);
      p.position.set(px, 8.1, pz);
      p.castShadow = true;
      p.receiveShadow = true;
      world3D.stageGroup.add(p);
    });
  });

  // 3) 各フロア構築（フラット付スロープ／100m杭分割／50mコンベア対応）
  const goalFloorIdx = stageDef.heroine ? stageDef.heroine.floorIdx : -1;
  for (let i = 0; i < stageDef.floors.length; i++) {
    const fl = stageDef.floors[i];
    const isGoal = fl.id === goalFloorIdx;
    const isConveyor = Boolean(fl.conveyor);

    if (fl.collapsibleCenter) {
      buildRivetCapableFloor(fl, stageDef.rivets || []);
    } else if (typeof fl.flatUntilX === 'number') {
      // 25m 6F など：左端フラット部＋右側スロープ部の2セグメントで物理と完全一致させる
      buildBeamSegment(world3D.stageGroup, fl.xMin, fl.flatUntilX, fl.yLeft, fl.yLeft, fl.color, isGoal, isConveyor, staticStrutTransforms);
      buildBeamSegment(world3D.stageGroup, fl.flatUntilX, fl.xMax, fl.yLeft, fl.yRight, fl.color, isGoal, isConveyor, staticStrutTransforms);
    } else {
      buildBeamSegment(world3D.stageGroup, fl.xMin, fl.xMax, fl.yLeft, fl.yRight, fl.color, isGoal, isConveyor, staticStrutTransforms);
    }

    // 階段ステップ表現（hasSteps フロア：InstancedMesh 収集）
    if (fl.hasSteps) {
      const stepCount = 12;
      const dx = fl.xMax - fl.xMin;
      const stepW = dx / stepCount;
      const bucketKey = `${Math.round(stepW * 1000)}_${fl.color}`;
      let bucket = stepBuckets.get(bucketKey);
      if (!bucket) {
        bucket = {
          geo: getSharedBoxGeo(stepW * 0.90, 0.08, 1.56),
          mat: getSharedStandardMat(`step_${fl.color}`, {
            color: fl.color === 0x14b8a6 ? 0x5eead4 : 0xfb7185,
            roughness: 0.48,
            metalness: 0.22
          }),
          positions: []
        };
        stepBuckets.set(bucketKey, bucket);
      }
      for (let s = 0; s < stepCount; s++) {
        const sx = fl.xMin + (s + 0.5) * stepW;
        const sy = getFloorY(fl, sx);
        bucket.positions.push(sx, sy - 0.025, 0);
      }
    }

    // 50m コンベア視覚マーカー
    if (isConveyor) {
      buildConveyorVisualStrip(fl);
    }
  }

  // 3b) 静的トラス InstancedMesh 一括生成（frustumCulled = false）
  if (staticStrutTransforms.length > 0) {
    const strutCount = staticStrutTransforms.length / 4;
    const strutGeo = getSharedBoxGeo(0.095, 0.24, 0.095);
    const strutMat = getSharedStandardMat('beam_strut_dark', { color: 0x0f172a, metalness: 0.6, roughness: 0.4 });
    const strutInst = new THREE.InstancedMesh(strutGeo, strutMat, strutCount);
    strutInst.frustumCulled = false;
    _instDummy.scale.set(1, 1, 1);
    for (let idx = 0; idx < strutCount; idx++) {
      const base = idx * 4;
      _instDummy.position.set(staticStrutTransforms[base], staticStrutTransforms[base + 1], staticStrutTransforms[base + 2]);
      _instDummy.rotation.set(0, 0, staticStrutTransforms[base + 3]);
      _instDummy.updateMatrix();
      strutInst.setMatrixAt(idx, _instDummy.matrix);
    }
    strutInst.instanceMatrix.needsUpdate = true;
    world3D.stageGroup.add(strutInst);
  }

  // 3c) 階段ステップ InstancedMesh 一括生成（frustumCulled = false）
  stepBuckets.forEach((bucket) => {
    const count = bucket.positions.length / 3;
    if (count <= 0) return;
    const stepInst = new THREE.InstancedMesh(bucket.geo, bucket.mat, count);
    stepInst.receiveShadow = true;
    stepInst.frustumCulled = false;
    _instDummy.rotation.set(0, 0, 0);
    _instDummy.scale.set(1, 1, 1);
    for (let idx = 0; idx < count; idx++) {
      const base = idx * 3;
      _instDummy.position.set(bucket.positions[base], bucket.positions[base + 1], bucket.positions[base + 2]);
      _instDummy.updateMatrix();
      stepInst.setMatrixAt(idx, _instDummy.matrix);
    }
    stepInst.instanceMatrix.needsUpdate = true;
    world3D.stageGroup.add(stepInst);
  });

  // 4) はしご構築（固定＆電動伸縮・100m 中央崩落はしご 5 本は collapsibleSegments 登録）
  const isInCollapsibleCenter = (fl, lx) =>
    Boolean(fl && fl.collapsibleCenter && lx > fl.collapsibleCenter.xMin && lx < fl.collapsibleCenter.xMax);
  for (let i = 0; i < stageDef.ladders.length; i++) {
    const lad = stageDef.ladders[i];
    const isCollapsibleLadder = !lad.retractable && (
      isInCollapsibleCenter(stageDef.floors[lad.fromFloor], lad.x) ||
      isInCollapsibleCenter(stageDef.floors[lad.toFloor], lad.x)
    );
    buildLadderGeometry(lad, i, isCollapsibleLadder ? null : fixedRungPositions, isCollapsibleLadder);
  }

  // 4b) 固定はしご横木 InstancedMesh 一括生成（frustumCulled = false）
  if (fixedRungPositions.length > 0) {
    const rungCount = fixedRungPositions.length / 3;
    const rungGeo = getSharedGeometry('ladder_rung_cyl', () => {
      const g = new THREE.CylinderGeometry(0.036, 0.036, 0.56, 8);
      g.rotateZ(Math.PI / 2);
      return g;
    });
    const rungMat = getSharedStandardMat('ladder_rung', { color: 0xe0f2fe, metalness: 0.4, roughness: 0.35 });
    const rungInst = new THREE.InstancedMesh(rungGeo, rungMat, rungCount);
    rungInst.frustumCulled = false;
    _instDummy.rotation.set(0, 0, 0);
    _instDummy.scale.set(1, 1, 1);
    for (let idx = 0; idx < rungCount; idx++) {
      const base = idx * 3;
      _instDummy.position.set(fixedRungPositions[base], fixedRungPositions[base + 1], fixedRungPositions[base + 2]);
      _instDummy.updateMatrix();
      rungInst.setMatrixAt(idx, _instDummy.matrix);
    }
    rungInst.instanceMatrix.needsUpdate = true;
    world3D.stageGroup.add(rungInst);
  }

  // 4c) 巨体ボス拉致演出専用の 2 本脱出ハシゴ構築（25m / 50m / 75m・物理完全分離）
  if (Array.isArray(stageDef.escapeLadders) && stageDef.escapeLadders.length > 0) {
    buildEscapeLadders(stageDef.escapeLadders);
  }

  // 5) 25m タルの山（ボス横の装飾ピラミッド）
  if (stageDef.hasBarrelStack && Array.isArray(stageDef.barrelStack)) {
    const bossFloor = stageDef.floors[stageDef.boss.floorIdx];
    for (let i = 0; i < stageDef.barrelStack.length; i++) {
      const sp = stageDef.barrelStack[i];
      const bMesh = createBarrelMesh(false);
      const fy = getFloorY(bossFloor, sp.x);
      bMesh.position.set(sp.x, fy + sp.yOff, sp.z);
      bMesh.rotation.y = sp.rotY;
      world3D.stageGroup.add(bMesh);
    }
  }

  // 6) オイル炉（25m 1F左端 ／ 50m 3F中央・Z_LAYERS.FURNACE 基準配置）
  for (let i = 0; i < stageDef.furnaces.length; i++) {
    const fn = stageDef.furnaces[i];
    const fMesh = createFurnaceMesh();
    fMesh.position.set(fn.x, fn.y, Z_LAYERS.FURNACE);
    world3D.stageGroup.add(fMesh);
    const flame = fMesh.getObjectByName('furnace-flame');
    if (flame) world3D.furnaceFlames.push(flame);
  }

  // 7) 75m 循環エレベーターシャフト＆台
  for (let i = 0; i < stageDef.elevators.length; i++) {
    buildElevatorShaft(stageDef.elevators[i]);
  }

  // 8) ヒロイン足元の光るゴールリング
  if (stageDef.heroine) {
    const ring = createGoalRingMesh();
    ring.position.set(stageDef.heroine.x, stageDef.heroine.y + 0.06, Z_LAYERS.HEROINE);
    world3D.stageGroup.add(ring);
    world3D.goalRingMesh = ring;
  }

  // 9) 背景の奥行き夜景ビルシルエット（L1 は完全不変・L2〜L5 は背景に対して均一コントラスト +11）
  const bgSilhouetteColors = [0x162036, 0x12243a, 0x112d2b, 0x291b11];
  const stageIdx = Number.isFinite(stageDef.index) ? clamp(Math.floor(stageDef.index), 0, 3) : 0;
  const bgSilhouetteColor = tierIdx === 0
    ? (bgSilhouetteColors[stageIdx] || 0x162036)
    : liftHexBrightness(bgColor, 11);
  const bgMat = getSharedBasicMat(`bg_building_flat_${stageIdx}_L${tierIdx}`, {
    color: bgSilhouetteColor,
    fog: false
  });
  const bgSpecs = [
    [-9.5, 6.0, -9.0, 3.2, 20, 2.5],
    [-4.5, 7.5, -11.0, 4.0, 24, 3.0],
    [ 1.5, 6.5, -12.0, 4.2, 22, 3.0],
    [ 7.5, 8.0, -10.0, 3.5, 26, 2.5],
    [11.2, 5.0, -9.0, 2.8, 18, 2.5]
  ];
  for (let i = 0; i < bgSpecs.length; i++) {
    const [bx, by, bz, bw, bh, bd] = bgSpecs[i];
    const b = new THREE.Mesh(getSharedBoxGeo(bw, bh, bd), bgMat);
    b.position.set(bx, by, bz);
    world3D.stageGroup.add(b);
  }
}

/**
 * WebGL コンテキストロスト復帰専用：進行中の論理配列（entities）を一切消去せず、
 * 地形および生存中全エンティティの 3D メッシュ・100m 抜済み杭プラグ・75m 乗車中リフト・25m 手持ちタル・空中電池ガイドリングを安全に再構築する
 */
export function rebuildStageAfterContextRestore() {
  const stageDef = stageRuntime.stageDef;
  if (!stageDef || !world3D.stageGroup || !world3D.entityGroup) return;

  // 1) 75m 乗車中エレベーターの識別子を退避
  const prevElevShaftId = player.onElevator ? player.onElevator.shaftId : null;
  const prevElevPlatIdx = player.onElevator ? player.onElevator.platformIndex : -1;

  // 2) 25m ボス手持ちタル参照を安全リセット
  bossCtrl.heldMesh = null;
  if (bossCtrl.mode === 'barrel_thrower' && bossCtrl.phase !== 'idle') {
    bossCtrl.phase = 'idle';
    bossCtrl.timer = 0;
    bossCtrl.released = false;
  }

  // 3) ステージ地形を再構築
  buildStageWorld(stageDef);

  // 4) 50m 伸縮はしご・75m エレベーターを現在の仮想時計 simTimeSec へ同期し乗車中リフトを再紐付け
  const t = safeFinite(gameState.simTimeSec, 0);
  for (let i = 0; i < stageRuntime.retractableLadders.length; i++) {
    const rl = stageRuntime.retractableLadders[i];
    const ratio = getLadderExtensionRatio(rl.ladder, t);
    rl.ratio = ratio;
    if (rl.slideGroup) {
      rl.slideGroup.position.y = lerp(rl.minSlideY, rl.maxSlideY, ratio);
    }
    syncRetractableLadderVisualState(rl, ratio >= 0.90);
  }

  if (stageRuntime.elevatorPlatforms.length > 0) {
    const diff = getLoopDifficulty(gameState.loop);
    const elevSpeedMul = 0.92 + diff.conveyorSpeedMul * 0.08;
    updateElevatorPlatforms(t, elevSpeedMul);
    for (let i = 0; i < stageRuntime.elevatorPlatforms.length; i++) {
      stageRuntime.elevatorPlatforms[i].prevY = stageRuntime.elevatorPlatforms[i].y;
    }
  }

  if (prevElevShaftId !== null && prevElevPlatIdx >= 0) {
    let matchedPlat = null;
    for (let i = 0; i < stageRuntime.elevatorPlatforms.length; i++) {
      const p = stageRuntime.elevatorPlatforms[i];
      if (p.shaftId === prevElevShaftId && p.platformIndex === prevElevPlatIdx) {
        matchedPlat = p;
        break;
      }
    }
    player.onElevator = matchedPlat;
  } else {
    player.onElevator = null;
  }

  // 5) 生存中エンティティの 3D メッシュのみ再生成して再登録（論理配列は一切変更しない・Z_LAYERS 準拠）
  for (let i = 0; i < entities.barrels.length; i++) {
    const b = entities.barrels[i];
    if (!b || !b.alive) {
      if (b) b.mesh = null;
      continue;
    }
    const mesh = createBarrelMesh(b.isIron);
    mesh.position.set(b.x, b.y, safeFinite(b.z, Z_LAYERS.HAZARD));
    world3D.entityGroup.add(mesh);
    b.mesh = mesh;
  }

  for (let i = 0; i < entities.enemies.length; i++) {
    const en = entities.enemies[i];
    if (!en || !en.alive) {
      if (en) en.mesh = null;
      continue;
    }
    const isDamagedSpiky = en.type === 'spiky' && safeFinite(en.hp, 2) <= 1;
    const mesh = createEnemyMesh(en.type, isDamagedSpiky);
    mesh.position.set(en.x, en.y, safeFinite(en.z, Z_LAYERS.ENEMY));
    mesh.rotation.y = en.dir > 0 ? 0.4 : -0.4;
    world3D.entityGroup.add(mesh);
    en.mesh = mesh;
  }

  for (let i = 0; i < entities.fireballs.length; i++) {
    const fb = entities.fireballs[i];
    if (!fb || !fb.alive) {
      if (fb) {
        fb.mesh = null;
        fb._flameRefs = null;
      }
      continue;
    }
    const mesh = createFireballMesh();
    mesh.position.set(fb.x, fb.y, safeFinite(fb.z, Z_LAYERS.FIREBALL));
    mesh.rotation.y = fb.dir > 0 ? 0.35 : -0.35;
    world3D.entityGroup.add(mesh);
    fb.mesh = mesh;
    fb._flameRefs = null;
  }

  for (let i = 0; i < entities.cans.length; i++) {
    const can = entities.cans[i];
    if (!can || !can.alive) {
      if (can) can.mesh = null;
      continue;
    }
    const mesh = createEnergyCanMesh(Boolean(can.isHighVolt));
    mesh.position.set(can.x, can.y, safeFinite(can.z, Z_LAYERS.HAZARD));
    world3D.entityGroup.add(mesh);
    can.mesh = mesh;
  }

  for (let i = 0; i < entities.jacks.length; i++) {
    const jk = entities.jacks[i];
    if (!jk || !jk.alive) {
      if (jk) jk.mesh = null;
      continue;
    }
    const mesh = createJackMesh();
    mesh.position.set(jk.x, jk.y, safeFinite(jk.z, Z_LAYERS.HAZARD));
    world3D.entityGroup.add(mesh);
    jk.mesh = mesh;
  }

  for (let i = 0; i < entities.crates.length; i++) {
    const cr = entities.crates[i];
    if (!cr || !cr.alive) {
      if (cr) cr.mesh = null;
      continue;
    }
    const mesh = createCrateMesh(cr.hasBattery);
    mesh.position.set(cr.x, cr.y, safeFinite(cr.z, Z_LAYERS.CRATE));
    world3D.entityGroup.add(mesh);
    cr.mesh = mesh;
  }

  for (let i = 0; i < entities.pickups.length; i++) {
    const pk = entities.pickups[i];
    if (!pk || pk.collected) {
      if (pk) {
        pk.mesh = null;
        pk._guideRing = null;
        pk._guideRingRoot = null;
      }
      continue;
    }
    const mesh = createPickupMesh(pk.kind, Boolean(pk.isFloating));
    mesh.position.set(pk.x, pk.y, safeFinite(pk.z, Z_LAYERS.PICKUP));
    world3D.entityGroup.add(mesh);
    pk.mesh = mesh;
    pk._guideRing = null;
    pk._guideRingRoot = null;
  }

  // 6) 100m 杭＆抜済みプラグ・中央崩落状態を完全同期
  for (let i = 0; i < entities.rivets.length; i++) {
    const r = entities.rivets[i];
    if (!r) continue;
    const plugGroup = world3D.rivetPlugMap.get(r.id);
    if (!r.pulled) {
      const mesh = createRivetMesh();
      mesh.position.set(r.x, r.y, Z_LAYERS.RIVET);
      world3D.entityGroup.add(mesh);
      r.mesh = mesh;
      if (plugGroup) plugGroup.visible = true;
    } else {
      r.mesh = null;
      if (plugGroup) {
        plugGroup.visible = r.holeOpen === false;
      }
    }
  }

  if (stageRuntime.isCollapsed) {
    for (let i = 0; i < world3D.collapsibleSegments.length; i++) {
      const seg = world3D.collapsibleSegments[i];
      if (seg && seg.group) {
        seg.group.visible = false;
        seg.falling = false;
      }
    }
  }

  // 7) プレイヤー・ボス・ヒロインの現在位置を同期（クリア拉致・崩落合流中のヒロイン位置跳ねを防止）
  if (world3D.playerGroup) {
    world3D.playerGroup.position.set(player.x, player.y, safeFinite(player.z, Z_LAYERS.PLAYER));
  }
  if (world3D.bossGroup) {
    world3D.bossGroup.position.set(bossCtrl.x, bossCtrl.y, safeFinite(bossCtrl.z, Z_LAYERS.BOSS));
    world3D.bossGroup.rotation.y = safeFinite(bossCtrl.rotY, 0);
  }
  if (
    world3D.friendGroup &&
    stageDef.heroine &&
    gameState.phase !== 'stage_clear' &&
    gameState.phase !== 'rivet_collapse'
  ) {
    world3D.friendGroup.position.set(stageDef.heroine.x, stageDef.heroine.y, Z_LAYERS.HEROINE);
  }
  updateShadowCameraFollow();
}

/* ============================================================================
 * 6. エンティティ個別スポナー ＆ メッシュ安全削除（インプレース配列更新）
 * ========================================================================== */

/**
 * エンティティグループから対象メッシュを取り除き非共有リソースのみ解放
 * @param {THREE.Object3D|null|undefined} mesh
 */
export function removeEntityMesh(mesh) {
  if (!mesh) return;
  if (world3D.entityGroup && mesh.parent === world3D.entityGroup) {
    world3D.entityGroup.remove(mesh);
  } else if (mesh.parent) {
    mesh.parent.remove(mesh);
  }
  disposeHierarchy(mesh);
}

/**
 * ステージクリア・100m 崩落瞬間に、空中に残る動的ハザード＆敵を一斉小粒子消滅させて画面をすっきり整える
 * collapseCenter === true（100m 崩落時）は、中央エリア（|x| < 1.85 かつ y > 1.5）の未破壊木箱＆未回収アイテムも中央床と同時落下させる
 * @param {boolean} [collapseCenter=false]
 */
export function clearHazardsOnStageClear(collapseCenter = false) {
  // 1) 25m タル一斉消滅
  for (let i = 0; i < entities.barrels.length; i++) {
    const b = entities.barrels[i];
    if (b && b.alive) {
      spawnParticles(b.x, b.y, safeFinite(b.z, Z_LAYERS.HAZARD), b.isIron ? 0x38bdf8 : 0xfbbf24, 3, 3.8);
    }
    if (b && b.mesh) removeEntityMesh(b.mesh);
  }
  clearArrayInPlace(entities.barrels);

  // 2) 50m エネルギー缶／高圧缶一斉消滅
  for (let i = 0; i < entities.cans.length; i++) {
    const c = entities.cans[i];
    if (c && c.alive) {
      spawnParticles(c.x, c.y + 0.34, safeFinite(c.z, Z_LAYERS.HAZARD), c.isHighVolt ? 0xe879f9 : 0xf97316, 3, 3.8);
    }
    if (c && c.mesh) removeEntityMesh(c.mesh);
  }
  clearArrayInPlace(entities.cans);

  // 3) 75m バウンドジャッキ一斉消滅
  for (let i = 0; i < entities.jacks.length; i++) {
    const jk = entities.jacks[i];
    if (jk && jk.alive) {
      spawnParticles(jk.x, jk.y + 0.35, safeFinite(jk.z, Z_LAYERS.HAZARD), 0xfde047, 3, 4.0);
    }
    if (jk && jk.mesh) removeEntityMesh(jk.mesh);
  }
  clearArrayInPlace(entities.jacks);

  // 4) 巡回敵・トゲ敵一斉消滅
  for (let i = 0; i < entities.enemies.length; i++) {
    const en = entities.enemies[i];
    if (en && en.alive) {
      spawnParticles(en.x, en.y + 0.4, safeFinite(en.z, Z_LAYERS.ENEMY), en.type === 'spiky' ? 0xc084fc : 0x34d399, 3, 4.0);
    }
    if (en && en.mesh) removeEntityMesh(en.mesh);
  }
  clearArrayInPlace(entities.enemies);

  // 5) 火の玉ボット一斉消滅
  for (let i = 0; i < entities.fireballs.length; i++) {
    const fb = entities.fireballs[i];
    if (fb && fb.alive) {
      spawnParticles(fb.x, fb.y + 0.4, safeFinite(fb.z, Z_LAYERS.FIREBALL), 0xf97316, 3, 4.2);
    }
    if (fb && fb.mesh) removeEntityMesh(fb.mesh);
  }
  clearArrayInPlace(entities.fireballs);

  // 6) 100m 中央崩落時のみ：中央エリア（|x| < 1.85 かつ y > 1.5）の未破壊木箱＆未回収アイテムを中央床と一緒に崩落させる
  if (collapseCenter) {
    for (let i = entities.crates.length - 1; i >= 0; i--) {
      const cr = entities.crates[i];
      if (!cr || !cr.alive) continue;
      if (Math.abs(cr.x) < 1.85 && cr.y > 1.5) {
        if (cr.mesh) {
          world3D.collapsibleSegments.push({
            group: cr.mesh,
            baseY: cr.mesh.position.y,
            vy: -1.1 - Math.random() * 0.6,
            rotSpeed: (Math.random() - 0.5) * 3.0,
            falling: true
          });
          cr.mesh = null;
        }
        swapRemoveAt(entities.crates, i);
      }
    }

    for (let i = entities.pickups.length - 1; i >= 0; i--) {
      const pk = entities.pickups[i];
      if (!pk || pk.collected) continue;
      if (Math.abs(pk.x) < 1.85 && pk.y > 1.5) {
        if (pk.mesh) {
          const guide = pk.mesh.getObjectByName('battery-guide-ring');
          if (guide) guide.visible = false;
          world3D.collapsibleSegments.push({
            group: pk.mesh,
            baseY: pk.mesh.position.y,
            vy: -1.0 - Math.random() * 0.6,
            rotSpeed: (Math.random() - 0.5) * 3.2,
            falling: true
          });
          pk.mesh = null;
        }
        swapRemoveAt(entities.pickups, i);
      }
    }
  }
}

/**
 * 25m タルを生成して entities.barrels へ追加
 */
export function spawnBarrelEntity(isIron, x, y, vx, vy, floorIdx, dropBounce = true) {
  if (!world3D.entityGroup) return null;
  const z = Z_LAYERS.HAZARD;
  const mesh = createBarrelMesh(isIron);
  mesh.position.set(x, y, z);
  world3D.entityGroup.add(mesh);

  const item = {
    id: `br_${Math.floor(gameState.simTimeSec * 1000)}_${entities.barrels.length}`,
    mesh,
    x,
    y,
    z,
    vx,
    vy,
    floorIdx,
    falling: false,
    dropBounce,
    onLadderDrop: false,
    isIron: Boolean(isIron),
    jumpedOver: false,
    alive: true
  };
  entities.barrels.push(item);
  return item;
}

/**
 * 巡回敵／トゲ敵を生成して entities.enemies へ追加
 */
export function spawnEnemyEntity(cfg, stageDef) {
  if (!world3D.entityGroup || !stageDef) return null;
  const fl = stageDef.floors[cfg.floorIdx] || stageDef.floors[0];
  const y = getFloorY(fl, cfg.x);
  const z = Z_LAYERS.ENEMY;
  const mesh = createEnemyMesh(cfg.type);
  mesh.position.set(cfg.x, y, z);
  world3D.entityGroup.add(mesh);

  const item = {
    floorIdx: cfg.floorIdx,
    x: cfg.x,
    y,
    z,
    type: cfg.type,
    hp: cfg.type === 'spiky' ? 2 : 1,
    stunTimer: 0,
    lastHitPunchSeq: -1,
    speed: cfg.speed,
    dir: cfg.dir,
    alive: true,
    mesh
  };
  entities.enemies.push(item);
  return item;
}

/**
 * 火の玉ボットを生成して entities.fireballs へ追加
 */
export function spawnFireballEntity(floorIdx, x, stageDef, speedMul = 1.0) {
  if (!world3D.entityGroup || !stageDef) return null;
  const fl = stageDef.floors[floorIdx] || stageDef.floors[0];
  const sx = clamp(safeFinite(x, 0), fl.xMin + 0.4, fl.xMax - 0.4);
  const y = getFloorY(fl, sx);
  const z = Z_LAYERS.FIREBALL;
  const mesh = createFireballMesh();
  mesh.position.set(sx, y, z);
  world3D.entityGroup.add(mesh);

  const item = {
    floorIdx,
    x: sx,
    y,
    z,
    dir: sx >= 0 ? -1 : 1,
    speed: 1.55 * safeFinite(speedMul, 1.0),
    onLadder: null,
    climbDir: 0,
    ladderCooldown: 1.2,
    jumpedOver: false,
    alive: true,
    mesh
  };
  entities.fireballs.push(item);
  return item;
}

/**
 * 50m エネルギー缶／高圧缶を生成して entities.cans へ追加
 * @param {number} floorIdx
 * @param {number} x
 * @param {number} dir
 * @param {number} speed
 * @param {object} stageDef
 * @param {boolean} [isHighVolt=false] true で通常パンチ弾かれの高圧缶を生成
 */
export function spawnEnergyCanEntity(floorIdx, x, dir, speed, stageDef, isHighVolt = false) {
  if (!world3D.entityGroup || !stageDef) return null;
  const fl = stageDef.floors[floorIdx] || stageDef.floors[0];
  const y = getFloorY(fl, x);
  const z = Z_LAYERS.HAZARD;
  const highVolt = Boolean(isHighVolt);
  const mesh = createEnergyCanMesh(highVolt);
  mesh.position.set(x, y, z);
  world3D.entityGroup.add(mesh);

  const item = {
    floorIdx,
    x,
    y,
    z,
    vy: 0,
    dir: dir >= 0 ? 1 : -1,
    speed: safeFinite(speed, 2.0),
    isHighVolt: highVolt,
    falling: false,
    jumpedOver: false,
    alive: true,
    mesh
  };
  entities.cans.push(item);
  return item;
}

/**
 * 75m バウンドジャッキを生成して entities.jacks へ追加
 */
export function spawnJackEntity(x, y, vx, vy, floorIdx) {
  if (!world3D.entityGroup) return null;
  const z = Z_LAYERS.HAZARD;
  const mesh = createJackMesh();
  mesh.position.set(x, y, z);
  world3D.entityGroup.add(mesh);

  const item = {
    floorIdx,
    x,
    y,
    z,
    vx,
    vy,
    dropping: false,
    jumpedOver: false,
    alive: true,
    mesh
  };
  entities.jacks.push(item);
  return item;
}

/**
 * 100m 光る杭（Rivet）を生成して entities.rivets へ追加
 */
export function spawnRivetEntity(rDef) {
  if (!world3D.entityGroup) return null;
  const mesh = createRivetMesh();
  mesh.position.set(rDef.x, rDef.y, Z_LAYERS.RIVET);
  world3D.entityGroup.add(mesh);

  const item = {
    id: rDef.id,
    floorIdx: rDef.floorIdx,
    x: rDef.x,
    y: rDef.y,
    holeHalfWidth: rDef.holeHalfWidth,
    pulled: false,
    holeOpen: true,
    holeDelay: 0,
    mesh
  };
  entities.rivets.push(item);
  return item;
}

/**
 * 100m 杭抜き時にボルトを除去する（holeOpen === false の遅延崩落中はプラグを残して点滅させる）
 * @param {object} rivet
 */
export function applyRivetPulledVisual(rivet) {
  if (!rivet) return;
  if (rivet.mesh) {
    removeEntityMesh(rivet.mesh);
    rivet.mesh = null;
  }
  const plugGroup = world3D.rivetPlugMap.get(rivet.id);
  if (plugGroup && rivet.holeOpen !== false) {
    plugGroup.visible = false;
  }
}

/**
 * 100m 杭抜き遅延崩落完了時に床プラグを非表示化し本物の貫通穴を開放する
 * @param {object} rivet
 */
export function openRivetHoleVisual(rivet) {
  if (!rivet) return;
  const plugGroup = world3D.rivetPlugMap.get(rivet.id);
  if (plugGroup) {
    plugGroup.visible = false;
    if (typeof plugGroup.userData.baseY === 'number') {
      plugGroup.position.y = plugGroup.userData.baseY;
    }
  }
}

/**
 * 100m 全8本杭抜き完了時に中央崩落セグメントの落下を開始させる
 */
export function triggerCenterFloorCollapseVisual() {
  stageRuntime.rivetTremorTimer = 0;
  for (let i = 0; i < world3D.collapsibleSegments.length; i++) {
    const seg = world3D.collapsibleSegments[i];
    seg.falling = true;
    seg.vy = -1.2 - i * 0.45;
  }
}

/**
 * 木箱を生成して entities.crates へ追加
 */
export function spawnCrateEntity(cfg, stageDef) {
  if (!world3D.entityGroup || !stageDef) return null;
  const fl = stageDef.floors[cfg.floorIdx] || stageDef.floors[0];
  const y = getFloorY(fl, cfg.x);
  const z = Z_LAYERS.CRATE;
  const mesh = createCrateMesh(cfg.hasBattery);
  mesh.position.set(cfg.x, y, z);
  world3D.entityGroup.add(mesh);

  const item = {
    floorIdx: cfg.floorIdx,
    x: cfg.x,
    y,
    z,
    hasBattery: Boolean(cfg.hasBattery),
    alive: true,
    mesh
  };
  entities.crates.push(item);
  return item;
}

/**
 * コイン／ハイパー電池ピックアップを生成して entities.pickups へ追加
 * @param {'battery'|'coin'} kind
 * @param {number} x
 * @param {number} y
 * @param {boolean} [isFloating=false] 空中浮遊電池の場合 true
 */
export function spawnPickupEntity(kind, x, y, isFloating = false) {
  if (!world3D.entityGroup) return null;
  const floating = Boolean(isFloating);
  const z = Z_LAYERS.PICKUP;
  const mesh = createPickupMesh(kind, floating);
  mesh.position.set(x, y, z);
  world3D.entityGroup.add(mesh);

  const item = {
    kind,
    x,
    y,
    z,
    isFloating: floating,
    collected: false,
    mesh
  };
  entities.pickups.push(item);
  return item;
}

/**
 * ステージ定義に従い、初期配置の敵・木箱・コイン・空中ハイパー電池・杭・初期火の玉を一括生成
 * @param {object} stageDef
 * @param {number} fireballSpeedMul
 */
export function populateStageEntities(stageDef, fireballSpeedMul = 1.0) {
  if (!stageDef) return;

  for (let i = 0; i < stageDef.enemies.length; i++) {
    spawnEnemyEntity(stageDef.enemies[i], stageDef);
  }
  for (let i = 0; i < stageDef.crates.length; i++) {
    spawnCrateEntity(stageDef.crates[i], stageDef);
  }
  for (let i = 0; i < stageDef.coins.length; i++) {
    const co = stageDef.coins[i];
    const fl = stageDef.floors[co.floorIdx] || stageDef.floors[0];
    spawnPickupEntity('coin', co.x, getFloorY(fl, co.x), false);
  }
  if (Array.isArray(stageDef.batteries)) {
    for (let i = 0; i < stageDef.batteries.length; i++) {
      const bt = stageDef.batteries[i];
      spawnPickupEntity('battery', bt.x, bt.y, true);
    }
  }
  for (let i = 0; i < stageDef.rivets.length; i++) {
    spawnRivetEntity(stageDef.rivets[i]);
  }

  // 初期火の玉ボット配置（50m/75m/100m）
  const fbCfg = stageDef.fireballConfig;
  if (fbCfg && fbCfg.initialCount > 0 && Array.isArray(fbCfg.spawnPositions)) {
    const count = Math.min(fbCfg.initialCount, fbCfg.spawnPositions.length);
    for (let i = 0; i < count; i++) {
      const pos = fbCfg.spawnPositions[i];
      spawnFireballEntity(pos.floorIdx, pos.x, stageDef, fireballSpeedMul);
    }
  }
}

/* ============================================================================
 * 7. ステージ動的ビジュアル更新（時間ベース・120Hz 倍速防止：第5章 5.2 準拠）
 * ========================================================================== */

/**
 * ゴールリング・オイル炉の炎・50m コンベア帯＆伸縮はしご・100m 遅延崩落プラグ＆中央床微振動／崩落のビジュアルを更新
 * @param {number} dt 秒
 * @param {number} simTimeSec 仮想時計（秒）
 */
export function updateStageVisuals(dt, simTimeSec) {
  const safeDt = clamp(safeFinite(dt, 0), 0, 0.05);
  const t = safeFinite(simTimeSec, 0);

  // ゴールリング回転
  if (world3D.goalRingMesh) {
    world3D.goalRingMesh.rotation.z = t * 2.0;
  }

  // オイル炉の炎揺らめき（秒ベース三角関数）
  for (let i = 0; i < world3D.furnaceFlames.length; i++) {
    const flame = world3D.furnaceFlames[i];
    const pulse = 0.88 + Math.sin(t * 14.0 + i * 1.7) * 0.16;
    flame.scale.set(1.0, pulse, 1.0);
    flame.rotation.y = t * 5.0 + i;
  }

  // 50m 反転コンベア移動ストリップ＆警告点滅
  for (let i = 0; i < world3D.conveyorVisuals.length; i++) {
    const cv = world3D.conveyorVisuals[i];
    let cState = null;
    for (let j = 0; j < stageRuntime.conveyorStates.length; j++) {
      if (stageRuntime.conveyorStates[j].floorIdx === cv.floorIdx) {
        cState = stageRuntime.conveyorStates[j];
        break;
      }
    }
    if (!cState) continue;

    const span = Math.max(0.1, cv.xMax - cv.xMin);
    const useWarnMat = cState.isWarning && (Math.floor(t * 12) % 2 === 0);
    const activeMat = useWarnMat ? cv.warnMat : cv.normalMat;
    const dx = cState.dir * cState.speed * safeDt;

    for (let k = 0; k < cv.chevrons.length; k++) {
      const m = cv.chevrons[k];
      let nx = m.position.x + dx;
      if (nx > cv.xMax) nx -= span;
      if (nx < cv.xMin) nx += span;
      m.position.x = nx;
      if (m.material !== activeMat) {
        m.material = activeMat;
      }
    }
  }

  // 50m 電動伸縮はしごスライド位置＆接続発光同期（ratio >= 0.90 の間のみ明るく発光）
  for (let i = 0; i < stageRuntime.retractableLadders.length; i++) {
    const rl = stageRuntime.retractableLadders[i];
    const ratio = getLadderExtensionRatio(rl.ladder, t);
    rl.ratio = ratio;
    if (rl.slideGroup) {
      rl.slideGroup.position.y = lerp(rl.minSlideY, rl.maxSlideY, ratio);
    }
    syncRetractableLadderVisualState(rl, ratio >= 0.90);
  }

  // 100m 遅延崩落中の杭プラグ点滅・ガタつき演出
  for (let i = 0; i < entities.rivets.length; i++) {
    const r = entities.rivets[i];
    if (!r || !r.pulled) continue;
    const plugGroup = world3D.rivetPlugMap.get(r.id);
    if (!plugGroup) continue;
    if (r.holeOpen === false) {
      plugGroup.visible = Math.floor(t * 28) % 2 === 0;
      const baseY = typeof plugGroup.userData.baseY === 'number' ? plugGroup.userData.baseY : plugGroup.position.y;
      plugGroup.position.y = baseY + Math.sin(t * 65.0 + r.id) * 0.035;
    } else if (plugGroup.visible) {
      plugGroup.visible = false;
    }
  }

  // 100m 杭抜き時の中央床ガタつき微振動演出（rivetTremorTimer 駆動）
  if (stageRuntime.rivetTremorTimer > 0 && !stageRuntime.isCollapsed && world3D.collapsibleSegments.length > 0) {
    stageRuntime.rivetTremorTimer = Math.max(0, stageRuntime.rivetTremorTimer - safeDt);
    const tremorActive = stageRuntime.rivetTremorTimer > 0;
    const tremorAmp = tremorActive ? clamp(stageRuntime.rivetTremorTimer / 0.22, 0.25, 1.0) * 0.052 : 0;
    for (let i = 0; i < world3D.collapsibleSegments.length; i++) {
      const seg = world3D.collapsibleSegments[i];
      if (!seg || seg.falling || !seg.group) continue;
      seg.group.position.y = tremorActive
        ? seg.baseY + Math.sin(t * 74.0 + i * 1.4) * tremorAmp
        : seg.baseY;
    }
  }

  // 100m 中央崩落セグメントの落下アニメーション
  for (let i = 0; i < world3D.collapsibleSegments.length; i++) {
    const seg = world3D.collapsibleSegments[i];
    if (!seg.falling || !seg.group) continue;
    seg.vy -= 18.0 * safeDt;
    seg.group.position.y += seg.vy * safeDt;
    seg.group.rotation.z += seg.rotSpeed * safeDt;
    if (seg.group.position.y < -4.0) {
      seg.group.visible = false;
      seg.falling = false;
    }
  }
}

/**
 * 75m 循環エレベーターの物理・描画位置を更新（固定物理ステップから呼び出す）
 * @param {number} simTimeSec 仮想時計（秒）
 * @param {number} speedMul 周回速度倍率
 */
export function updateElevatorPlatforms(simTimeSec, speedMul = 1.0) {
  const plats = stageRuntime.elevatorPlatforms;
  for (let i = 0; i < plats.length; i++) {
    const p = plats[i];
    p.prevY = p.y;
    const nextY = getElevatorPlatformY(p.shaft, p.platformIndex, simTimeSec, speedMul);
    p.y = nextY;
    if (p.mesh) {
      p.mesh.position.y = nextY;
    }
  }
}