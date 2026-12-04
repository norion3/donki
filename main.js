/**
 * main.js
 * @version v1.6 (First-Launch Opening Cutscene Integration, Safe Tap-Skip & Zero BGM Leak - Phase 10)
 * @changes
 *   - presentation.js から initIntroCutscene / updateIntroCutscene / finishIntroCutscene / getIntroElapsedSec をインポートし、初回起動 ST 1-1 限定のオープニング演出（gameState.phase = 'intro'）を統合
 *   - startNewGame(startPlaying, playIntro) にて buildActiveStageScene() 実行前に gameState.phase = 'intro' を設定することで、OP 開始時の BGM 瞬間漏れとリスタートボタン瞬きをゼロ化
 *   - OP 中（0.45 秒以降）の画面タップによるスキップ（音量ボタン・ユーティリティ・デバッグ UI は除外・#app-root キャプチャで子要素誤爆遮断）および WebGL コンテキスト復帰時の安全な playing 移行（finishIntroCutscene / clearFloatTexts / resetInputState / syncCurrentBgm）を追加
 *
 * Tier 4 統合エントリモジュール：全モジュール結線・メインゲームループ・ステージ／周回進行管理
 */

import {
  PHYSICS_SUBSTEPS,
  PLAYER_MAX_HP,
  POWER_UP_WARN_SEC,
  STAGE_META,
  ENABLE_DEBUG_TOOLS,
  getLoopDifficulty,
  clamp,
  safeFinite
} from './constants.js?v=1';

import { getStageDef } from './stages.js?v=1';

import {
  gameState,
  stageRuntime,
  entities,
  prepareStageState,
  initNewRunState
} from './world_state.js?v=1';

import { sound } from './audio.js?v=1';

import {
  initWorld,
  loadRobotCharacters,
  buildStageWorld,
  rebuildStageAfterContextRestore,
  populateStageEntities,
  syncInitialCharacterTransforms,
  updateStageVisuals,
  updateParticles,
  updateCharacterAnimations,
  updateShadowCameraFollow,
  renderScene
} from './world.js?v=1';

import {
  snapCameraToStage,
  updateCamera
} from './camera.js?v=1';

import {
  stepFixedPhysics,
  resetPhysicsAccumulator
} from './physics.js?v=1';

import {
  initIntroCutscene,
  updateIntroCutscene,
  finishIntroCutscene,
  getIntroElapsedSec
} from './presentation.js?v=1';

import {
  registerPlayerCallbacks,
  updatePlayer,
  updatePlayerGameOverAnim,
  updatePlayerStageClearAnim,
  updatePlayerRivetCollapseAnim
} from './player_ctrl.js?v=1';

import {
  stepStageElevators,
  updateAllEntities,
  updateBossCollapseAnim
} from './entity.js?v=1';

import { injectStyles } from './style.js?v=1';

import {
  uiRefs,
  mountDOM,
  bindSafeTap,
  syncSoundButtonUI,
  setResetConfirmUI,
  updateHUD,
  showGameOverModal,
  hideModal,
  hideStageBanner,
  isDebugPanelOpen,
  setDebugSelectionUI,
  openDebugPanel,
  closeDebugPanel,
  flushFloatTextQueue,
  clearFloatTexts,
  updateLayout
} from './dom_ui.js?v=1';

import {
  initInput,
  refreshInputRects,
  resetInputState
} from './input.js?v=1';

/* ============================================================================
 * 1. ループ・起動制御ステート（rAF 単一保証 ＆ 60fps描画省電力 ＆ リザルト静止）
 * ========================================================================== */

let isAppBooted = false;
let isModelReady = false;
let hasPlayedOpeningIntro = false;
let animFrameId = null;
let lastFrameWallMs = 0;
let idleVisualSec = 0;
let isGameOverModalShown = false;
let orientationTimerId = null;

/** 初回オープニング演出の誤タップスキップ防止最小経過時間（秒） */
const INTRO_SKIP_MIN_SEC = 0.45;

/** 120Hz ProMotion 端末向け 60fps 上限描画アキュムレータ（60Hz ジッタ誤スキップ回避の 12.0ms 閾値） */
const RENDER_MIN_INTERVAL_MS = 12.0;
let renderAccumMs = RENDER_MIN_INTERVAL_MS;

/** リスタート 2タップ確認ステート（2.5秒未入力で自動解除） */
let isResetConfirmArmed = false;
let resetConfirmTimerId = null;
const RESET_CONFIRM_TIMEOUT_MS = 2500;

/** デバッグパネル選択中ステート（ENABLE_DEBUG_TOOLS=true 時のみ使用） */
let debugSelectedStage = 0;
let debugSelectedLevel = 1;

/** リザルト表示後に省電力静止へ移行するまでの安定待ち時間（秒） */
const RESULT_SETTLE_DELAY_SEC = 0.85;

/**
 * 現在時刻（ms）を安全に取得
 * @returns {number}
 */
function getNowMs() {
  return (typeof performance !== 'undefined' && typeof performance.now === 'function')
    ? performance.now()
    : Date.now();
}

/**
 * 現在のゲーム状態・デバッグ一時停止・コンテキスト状態に応じて 8bit BGM を同期制御
 */
function syncCurrentBgm() {
  const isPlaying = gameState.phase === 'playing' && !gameState.isWaitingStart;
  const isPaused = ENABLE_DEBUG_TOOLS && isDebugPanelOpen();

  if (!isPlaying || isPaused || gameState.isContextLost) {
    if (typeof sound.pauseBgm === 'function') {
      sound.pauseBgm();
    }
    return;
  }

  if (typeof sound.syncBgm === 'function') {
    const isPower = gameState.powerTimer > 0;
    sound.syncBgm({
      active: true,
      stageIndex: gameState.stageIndex,
      isPower,
      isPowerWarn: isPower && gameState.powerTimer <= POWER_UP_WARN_SEC
    });
  }
}

/**
 * 初回オープニング演出（intro）を完了または安全スキップし、playing ＆ BGM へ移行
 * @param {boolean} wasSkipped スキップまたはコンテキスト復帰による強制終了の場合 true
 */
function completeIntroToPlaying(wasSkipped = false) {
  if (gameState.phase !== 'intro') return;

  if (wasSkipped) {
    finishIntroCutscene(true);
    clearFloatTexts();
  }

  gameState.phase = 'playing';
  gameState.isWaitingStart = false;
  gameState.hudDirty = true;

  resetInputState();
  resetPhysicsAccumulator();
  renderAccumMs = RENDER_MIN_INTERVAL_MS;
  lastFrameWallMs = getNowMs();
  updateHUD(true);
  syncCurrentBgm();
}

/**
 * OP 再生中のタップスキップ（0.45 秒以降・音量＆デバッグ UI 除外・子要素初手誤爆遮断）を登録
 */
function bindIntroSkipListeners() {
  const root = uiRefs.appRoot;
  if (!root) return;

  const isExcludedSkipTarget = (target) => {
    if (!target || typeof target.closest !== 'function') return false;
    return Boolean(
      target.closest('[data-audio-toggle="true"], #btn-sound, #utility-dock, #btn-debug, #debug-panel')
    );
  };

  const handleIntroPointerSkip = (e) => {
    if (gameState.phase !== 'intro') return;
    if (ENABLE_DEBUG_TOOLS && isDebugPanelOpen()) return;
    if (isExcludedSkipTarget(e.target)) return;
    if (getIntroElapsedSec() < INTRO_SKIP_MIN_SEC) return;

    if (e.cancelable) e.preventDefault();
    e.stopPropagation();
    completeIntroToPlaying(true);
  };

  // window キャプチャ（audio.js の復帰リカバリ）より後、子操作ボタンより前で捕捉し初手誤爆を物理遮断
  root.addEventListener('touchstart', handleIntroPointerSkip, { capture: true, passive: false });
  root.addEventListener('mousedown', handleIntroPointerSkip, { capture: true });

  window.addEventListener('keydown', (e) => {
    if (gameState.phase !== 'intro') return;
    if (ENABLE_DEBUG_TOOLS && isDebugPanelOpen()) return;
    if (getIntroElapsedSec() < INTRO_SKIP_MIN_SEC) return;

    const code = e.code;
    if (code === 'Space' || code === 'Enter' || code === 'Escape') {
      if (e.cancelable) e.preventDefault();
      completeIntroToPlaying(true);
    }
  });
}

/* ============================================================================
 * 2. Layer 1 初期スピナーの 250ms フェードアウト除去（第1章 1.4 準拠）
 * ========================================================================== */

/**
 * Layer 1（gravity_loader.html / index.html）の初期ローディングオーバーレイを安全にフェードアウト除去
 */
function dismissLoaderSplash() {
  if (typeof document === 'undefined') return;
  const splash =
    document.getElementById('loader-screen') ||
    document.getElementById('gravity-loader-splash');
  if (!splash || splash.dataset.dismissed === 'true') return;

  splash.dataset.dismissed = 'true';
  splash.style.transition = 'opacity 0.25s ease';
  splash.style.opacity = '0';
  splash.style.pointerEvents = 'none';

  window.setTimeout(() => {
    if (splash && splash.parentNode) {
      splash.parentNode.removeChild(splash);
    }
  }, 260);
}

/* ============================================================================
 * 3. ステージ 3D 構築・新規ラン開始・4ステージ＆周回ループ進行
 * ========================================================================== */

/**
 * リスタート 2タップ確認状態を即時解除
 */
function clearResetConfirm() {
  if (resetConfirmTimerId !== null) {
    window.clearTimeout(resetConfirmTimerId);
    resetConfirmTimerId = null;
  }
  if (isResetConfirmArmed) {
    isResetConfirmArmed = false;
    setResetConfirmUI(false);
  }
}

/**
 * 下段中央リスタートボタンの 2タップ確認ハンドラ（1回目で点灯待機、2.5秒以内の2回目で実行）
 */
function handleQuickResetTap() {
  if (!isResetConfirmArmed) {
    isResetConfirmArmed = true;
    setResetConfirmUI(true);
    if (resetConfirmTimerId !== null) {
      window.clearTimeout(resetConfirmTimerId);
    }
    resetConfirmTimerId = window.setTimeout(() => {
      resetConfirmTimerId = null;
      isResetConfirmArmed = false;
      setResetConfirmUI(false);
    }, RESET_CONFIRM_TIMEOUT_MS);
    return;
  }

  clearResetConfirm();
  startNewGame(true, false);
}

/**
 * 状態初期化済みの現在ステージに対して 3D 地形・エンティティ・キャラ・カメラを一括構築
 */
function buildActiveStageScene() {
  const stageDef = getStageDef(gameState.stageIndex);
  const diff = getLoopDifficulty(gameState.loop);

  resetPhysicsAccumulator();
  renderAccumMs = RENDER_MIN_INTERVAL_MS;
  resetInputState();
  clearFloatTexts();
  sound.resetRuntime();

  buildStageWorld(stageDef);
  populateStageEntities(stageDef, diff.fireballSpeedMul);
  syncInitialCharacterTransforms(stageDef);

  if (gameState.phase === 'intro') {
    initIntroCutscene(stageDef);
  }

  updateLayout();
  snapCameraToStage();
  updateShadowCameraFollow();
  updateHUD(true);
  hideStageBanner();
  syncCurrentBgm();
}

/**
 * 新規ラン（1周目 ST 1-1・スコア 0・HP 満タン）を開始または待機背景を構築
 * @param {boolean} startPlaying true で即時プレイ開始（または初回 OP 再生）、false でロード待機状態
 * @param {boolean} [playIntro=false] true かつ初回のみオープニング演出を再生
 */
function startNewGame(startPlaying = true, playIntro = false) {
  clearResetConfirm();
  if (ENABLE_DEBUG_TOOLS && isDebugPanelOpen()) {
    closeDebugPanel();
  }
  isGameOverModalShown = false;
  initNewRunState(startPlaying);

  // buildActiveStageScene() 前に intro へ設定し、BGM 瞬間漏れ・リスタートボタン瞬きをゼロ化
  if (startPlaying && playIntro && !hasPlayedOpeningIntro) {
    hasPlayedOpeningIntro = true;
    gameState.phase = 'intro';
    gameState.isWaitingStart = false;
    gameState.hudDirty = true;
  }

  if (startPlaying) {
    hideModal(false);
  }

  buildActiveStageScene();

  if (startPlaying) {
    lastFrameWallMs = getNowMs();
    if (animFrameId === null && !gameState.isContextLost) {
      startMainLoop();
    }
  }
}

/**
 * 次ステージまたは次周回 ST N-1 へシームレスに遷移
 * @param {number} nextStageIndex 0..3
 * @param {number} nextLoop 1..N
 */
function advanceToStage(nextStageIndex, nextLoop) {
  clearResetConfirm();
  isGameOverModalShown = false;
  hideModal(true);
  prepareStageState(nextStageIndex, nextLoop, 'playing');
  buildActiveStageScene();
  lastFrameWallMs = getNowMs();
}

/**
 * 25m / 50m / 75m クリア余韻完了後の次ステージ自動遷移ハンドラ
 */
function handleStageClearAfterglow() {
  if (gameState.phase !== 'stage_clear') return;
  const nextStageIdx = gameState.stageIndex + 1;
  if (nextStageIdx < STAGE_META.length) {
    advanceToStage(nextStageIdx, gameState.loop);
  } else {
    advanceToStage(0, gameState.loop + 1);
  }
}

/**
 * 100m 全8本杭抜き＆ボス大墜落余韻完了後の次周回 25m 遷移ハンドラ
 */
function handleRivetCollapseAfterglow() {
  if (gameState.phase !== 'rivet_collapse') return;
  const nextLoop = gameState.loop + 1;
  advanceToStage(0, nextLoop);
}

/**
 * ゲームオーバー余韻完了後のシンプル得点リザルトモーダル表示ハンドラ
 */
function handleGameOverAfterglow() {
  if (gameState.phase !== 'gameover') return;
  isGameOverModalShown = true;
  gameState.resultSettleTimer = 0;

  showGameOverModal(gameState.score);
}

/* ============================================================================
 * 3.5 デバッグ用 ステージ＆レベル即時ワープ・一時停止制御（第2層・第3層遮断付）
 * ========================================================================== */

/**
 * 指定ステージ（0..3）＆レベル（1..5）へスコア0・HP満タンで即時開始（第3層遮断付）
 * @param {number} stageIndex 0..3
 * @param {number} loopNum 1..5
 */
function jumpToDebugStage(stageIndex, loopNum) {
  if (!ENABLE_DEBUG_TOOLS) return;
  if (!isModelReady) return;

  const safeStage = clamp(Math.floor(safeFinite(stageIndex, 0)), 0, STAGE_META.length - 1);
  const safeLevel = clamp(Math.floor(safeFinite(loopNum, 1)), 1, 5);

  if (gameState.phase === 'intro') {
    finishIntroCutscene(true);
  }

  clearResetConfirm();
  closeDebugPanel();
  isGameOverModalShown = false;
  hideModal(true);

  gameState.score = 0;
  gameState.hp = PLAYER_MAX_HP;
  gameState.maxHp = PLAYER_MAX_HP;
  gameState.hasReportedScore = false;
  gameState.simTimeSec = 0;

  prepareStageState(safeStage, safeLevel, 'playing');
  buildActiveStageScene();

  lastFrameWallMs = getNowMs();
  if (animFrameId === null && !gameState.isContextLost) {
    startMainLoop();
  }
}

/**
 * デバッグパネルの開閉トグル（展開時は入力解放＆一時停止＆BGM停止、閉じる際は安全再開）
 */
function toggleDebugPanel() {
  if (!ENABLE_DEBUG_TOOLS) return;
  if (!isModelReady) return;

  if (isDebugPanelOpen()) {
    closeDebugPanel();
    resetPhysicsAccumulator();
    renderAccumMs = RENDER_MIN_INTERVAL_MS;
    lastFrameWallMs = getNowMs();
    syncCurrentBgm();
    return;
  }

  clearResetConfirm();
  resetInputState();
  resetPhysicsAccumulator();
  if (typeof sound.pauseBgm === 'function') {
    sound.pauseBgm();
  }
  debugSelectedStage = clamp(Math.floor(safeFinite(gameState.stageIndex, 0)), 0, STAGE_META.length - 1);
  debugSelectedLevel = clamp(Math.floor(safeFinite(gameState.loop, 1)), 1, 5);
  openDebugPanel(debugSelectedStage, debugSelectedLevel);
}

/**
 * デバッグ用 UI へ 8イベント安全タップを接続（第2層イベント遮断・開閉デバウンス 350ms 統一）
 */
function bindDebugControls() {
  if (!ENABLE_DEBUG_TOOLS) return;

  bindSafeTap(uiRefs.btnDebug, toggleDebugPanel, { debounceMs: 350 });

  bindSafeTap(
    uiRefs.btnDebugClose,
    () => {
      if (!ENABLE_DEBUG_TOOLS) return;
      closeDebugPanel();
      resetPhysicsAccumulator();
      renderAccumMs = RENDER_MIN_INTERVAL_MS;
      lastFrameWallMs = getNowMs();
      syncCurrentBgm();
    },
    { debounceMs: 350 }
  );

  for (let i = 0; i < uiRefs.debugStageBtns.length; i++) {
    const btn = uiRefs.debugStageBtns[i];
    bindSafeTap(
      btn,
      () => {
        if (!ENABLE_DEBUG_TOOLS) return;
        const val = parseInt(btn.dataset.debugStage || '0', 10);
        debugSelectedStage = clamp(safeFinite(val, 0), 0, STAGE_META.length - 1);
        setDebugSelectionUI(debugSelectedStage, debugSelectedLevel);
      },
      { debounceMs: 120 }
    );
  }

  for (let i = 0; i < uiRefs.debugLevelBtns.length; i++) {
    const btn = uiRefs.debugLevelBtns[i];
    bindSafeTap(
      btn,
      () => {
        if (!ENABLE_DEBUG_TOOLS) return;
        const val = parseInt(btn.dataset.debugLevel || '1', 10);
        debugSelectedLevel = clamp(safeFinite(val, 1), 1, 5);
        setDebugSelectionUI(debugSelectedStage, debugSelectedLevel);
      },
      { debounceMs: 120 }
    );
  }

  bindSafeTap(uiRefs.btnDebugApply, () => {
    jumpToDebugStage(debugSelectedStage, debugSelectedLevel);
  });
}

/* ============================================================================
 * 4. 固定サブステップ実行 ＆ 単一 rAF メインループ（第4章 4.1〜4.2 厳守）
 * ========================================================================== */

/**
 * 60Hz 基準の固定物理サブステップ（エレベーター → プレイヤー → 全ギミック＆敵）
 * @param {number} subDtSec 固定サブステップ秒
 */
function runPhysicsSubStep(subDtSec) {
  if (gameState.phase !== 'playing' || gameState.isWaitingStart) return;
  stepStageElevators();
  updatePlayer(subDtSec);
  if (gameState.phase !== 'playing') return;
  updateAllEntities(subDtSec);
}

/**
 * 単一 requestAnimationFrame ループ本体
 * - 固定物理ステップ・ヒットストップ実時間減算・BGM 同期は毎 rAF で実行
 * - 描画更新は 12.0ms アキュムレータで 60fps 上限へ制御し 120Hz 端末の重複描画負荷を半減
 * @param {number} nowMs
 */
function mainLoop(nowMs) {
  animFrameId = null;

  if (gameState.isContextLost) {
    return;
  }

  animFrameId = window.requestAnimationFrame(mainLoop);

  const safeNow = safeFinite(nowMs, getNowMs());
  if (lastFrameWallMs <= 0) {
    lastFrameWallMs = safeNow;
  }
  const deltaMs = Math.max(0, safeNow - lastFrameWallMs);
  lastFrameWallMs = safeNow;

  // デバッグパネル展開中は物理・制限時間・余韻タイマー・アニメーション・BGM を一時停止
  if (ENABLE_DEBUG_TOOLS && isDebugPanelOpen()) {
    if (typeof sound.pauseBgm === 'function') {
      sound.pauseBgm();
    }
    return;
  }

  // リザルト完全静止省電力モード（第5章 5.2 準拠：全演出終了後は不要な毎フレーム描画をスキップ）
  if (gameState.phase === 'gameover' && gameState.isResultSettled) {
    return;
  }

  // ヒットストップ中は実経過時間で減算しつつ物理進行を止め、60fps 上限で描画のみ維持
  if (gameState.hitstopTimer > 0) {
    const rawDt = clamp(deltaMs * 0.001, 0, 0.05);
    gameState.hitstopTimer = Math.max(0, gameState.hitstopTimer - rawDt);
    renderAccumMs += deltaMs;
    if (renderAccumMs < RENDER_MIN_INTERVAL_MS) {
      return;
    }
    const hitVisDt = clamp(renderAccumMs * 0.001, 0, 0.05);
    renderAccumMs = 0;
    updateCamera(hitVisDt * 0.35);
    renderScene();
    return;
  }

  // 60Hz 基準固定タイムステップ駆動（仮想時計 simTimeSec を実実行分のみ毎 rAF で進行）
  if (gameState.phase === 'playing' && !gameState.isWaitingStart) {
    stepFixedPhysics(deltaMs, runPhysicsSubStep, PHYSICS_SUBSTEPS, true);
  }

  // 8bit BGM 状態同期（ステージ・ハイパー・残り1.5秒警告・非プレイ時停止）
  syncCurrentBgm();

  // 12.0ms 描画アキュムレータによる 120Hz→60fps 描画省電力制御
  renderAccumMs += deltaMs;
  if (renderAccumMs < RENDER_MIN_INTERVAL_MS) {
    return;
  }
  const visDt = clamp(renderAccumMs * 0.001, 0, 0.05);
  renderAccumMs = 0;

  // --------------------------------------------------------------------------
  // フェーズ別ビジュアル＆余韻進行ディスパッチ
  // --------------------------------------------------------------------------
  if (gameState.phase === 'playing' && !gameState.isWaitingStart) {
    updateStageVisuals(visDt, gameState.simTimeSec);
    updateParticles(visDt);
    updateCharacterAnimations(visDt);
    updateCamera(visDt);
  } else if (gameState.phase === 'intro') {
    idleVisualSec += visDt;
    const introDone = updateIntroCutscene(visDt);
    updateStageVisuals(visDt, idleVisualSec);
    updateParticles(visDt);
    updateCharacterAnimations(visDt);
    updateCamera(visDt);

    if (introDone) {
      completeIntroToPlaying(false);
    }
  } else if (gameState.isWaitingStart || gameState.phase === 'title' || gameState.phase === 'loading') {
    // 開始待機状態の進行停止原則（第3章 3.4）：物理・入力・タイマー停止、背景アイドルのみ描画
    idleVisualSec += visDt;
    updateStageVisuals(visDt, idleVisualSec);
    updateCharacterAnimations(visDt);
    updateCamera(visDt);
  } else if (gameState.phase === 'stage_clear') {
    idleVisualSec += visDt;
    updatePlayerStageClearAnim(visDt);
    updateStageVisuals(visDt, gameState.simTimeSec + idleVisualSec);
    updateParticles(visDt);
    updateCharacterAnimations(visDt);
    updateCamera(visDt);

    if (gameState.afterglowTimer > 0) {
      gameState.afterglowTimer = Math.max(0, gameState.afterglowTimer - visDt);
      if (gameState.afterglowTimer <= 0) {
        handleStageClearAfterglow();
      }
    }
  } else if (gameState.phase === 'rivet_collapse') {
    idleVisualSec += visDt;
    updateBossCollapseAnim(visDt);
    updatePlayerRivetCollapseAnim(visDt);
    updateStageVisuals(visDt, gameState.simTimeSec + idleVisualSec);
    updateParticles(visDt);
    updateCharacterAnimations(visDt);
    updateCamera(visDt);

    if (gameState.afterglowTimer > 0) {
      gameState.afterglowTimer = Math.max(0, gameState.afterglowTimer - visDt);
      if (gameState.afterglowTimer <= 0) {
        handleRivetCollapseAfterglow();
      }
    }
  } else if (gameState.phase === 'gameover') {
    updatePlayerGameOverAnim(visDt);
    updateParticles(visDt);
    updateCharacterAnimations(visDt);
    updateCamera(visDt);

    if (!isGameOverModalShown && gameState.afterglowTimer > 0) {
      gameState.afterglowTimer = Math.max(0, gameState.afterglowTimer - visDt);
      if (gameState.afterglowTimer <= 0) {
        handleGameOverAfterglow();
      }
    }

    // リザルト表示済みかつパーティクル消滅後に完全静止省電力へ移行
    if (isGameOverModalShown && entities.particles.length === 0) {
      gameState.resultSettleTimer += visDt;
      if (gameState.resultSettleTimer >= RESULT_SETTLE_DELAY_SEC) {
        gameState.isResultSettled = true;
      }
    }
  }

  updateShadowCameraFollow();
  flushFloatTextQueue();
  updateHUD(false);
  renderScene();
}

/**
 * 単一保証されたメインループを停止
 */
function stopMainLoop() {
  if (animFrameId !== null) {
    window.cancelAnimationFrame(animFrameId);
    animFrameId = null;
  }
}

/**
 * 単一保証されたメインループを開始（二重起動を物理遮断）
 */
function startMainLoop() {
  stopMainLoop();
  lastFrameWallMs = getNowMs();
  renderAccumMs = RENDER_MIN_INTERVAL_MS;
  animFrameId = window.requestAnimationFrame(mainLoop);
}

/* ============================================================================
 * 5. リサイズ ＆ レイアウト同期監視（第7章 7.2 準拠）
 * ========================================================================== */

/**
 * レイアウト再計算＋入力Rectキャッシュ更新＋省電力静止中／一時停止中の1フレーム再描画
 */
function handleLayoutResize() {
  updateLayout({
    onAfterResize: (sizeChanged) => {
      refreshInputRects();
      if (sizeChanged) {
        resetInputState();
      }
      if ((gameState.isResultSettled || isDebugPanelOpen()) && !gameState.isContextLost) {
        updateCamera(0.016);
        renderScene();
      }
    }
  });
}

/**
 * 画面リサイズ・回転・visualViewport・キーボード blur の監視を単一登録
 */
function bindLayoutListeners() {
  window.addEventListener('resize', handleLayoutResize);

  window.addEventListener('orientationchange', () => {
    if (orientationTimerId !== null) {
      window.clearTimeout(orientationTimerId);
    }
    orientationTimerId = window.setTimeout(() => {
      orientationTimerId = null;
      handleLayoutResize();
    }, 150);
  });

  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', handleLayoutResize);
    window.visualViewport.addEventListener('scroll', handleLayoutResize);
  }

  // 万一テキスト入力から抜けた際の iOS スクロールズレ復帰（第7章 7.2 準拠）
  window.addEventListener('focusout', () => {
    window.scrollTo(0, 0);
    handleLayoutResize();
  });

  // WebView 起動直後のレイアウト確定ズレ対策：次フレームで1回追加同期
  window.requestAnimationFrame(handleLayoutResize);
}

/* ============================================================================
 * 6. アプリケーション起動シーケンス（自律 DOM マウント順序厳守）
 * ========================================================================== */

/**
 * アプリ全体を同期初期化し、GLTF ロード完了直後に初回 OP 演出を経て ST 1-1 を開始する
 */
function bootApplication() {
  if (isAppBooted) return;
  isAppBooted = true;

  // デバッグ3層遮断確認（ENABLE_DEBUG_TOOLS === false のためデバッグ要素・イベントは一切生成しない）
  if (ENABLE_DEBUG_TOOLS) {
    console.info('[Main] Debug tools enabled.');
  }

  // 1) 最優先同期マウント：必ず injectStyles() → mountDOM() の順で実行（第1章 1.4 厳守）
  injectStyles();
  mountDOM();

  // 2) 画面レイアウト初期同期
  handleLayoutResize();

  // 3) 3D ワールド構築（WebGL コンテキストロスト防護コールバック接続）
  initWorld(uiRefs.canvasContainer, {
    onContextLost: () => {
      stopMainLoop();
      resetInputState();
      if (typeof sound.pauseBgm === 'function') {
        sound.pauseBgm();
      }
      sound.stopAllLoops();
    },
    onContextRestored: () => {
      resetPhysicsAccumulator();
      renderAccumMs = RENDER_MIN_INTERVAL_MS;
      handleLayoutResize();
      if (gameState.phase === 'intro') {
        finishIntroCutscene(true);
        clearFloatTexts();
        gameState.phase = 'playing';
        gameState.isWaitingStart = false;
        gameState.hudDirty = true;
        resetInputState();
      }
      if (stageRuntime.stageDef) {
        rebuildStageAfterContextRestore(stageRuntime.stageDef);
      }
      snapCameraToStage();
      updateShadowCameraFollow();
      updateHUD(true);
      syncCurrentBgm();
      startMainLoop();
    }
  });

  // 4) 入力・OPスキップ・iOS ジェスチャーマスク・Web Audio 5経路自動復旧バインド
  initInput();
  bindIntroSkipListeners();
  sound.bindRecovery();
  syncSoundButtonUI(sound.isEnabled());

  // 5) プレイヤー遷移コールバック結線
  registerPlayerCallbacks({
    onGameOverAfterglow: handleGameOverAfterglow,
    onStageClearAfterglow: handleStageClearAfterglow,
    onRivetCollapseAfterglow: handleRivetCollapseAfterglow,
    onForceReleaseInput: resetInputState
  });

  // 6) UI ボタンへ 8イベント安全タップ規格を接続（音量・リスタートのデバウンス 350ms 統一）
  bindSafeTap(
    uiRefs.btnSound,
    () => {
      const nextOn = sound.toggle();
      syncSoundButtonUI(nextOn);
      syncCurrentBgm();
    },
    { debounceMs: 350 }
  );

  bindSafeTap(
    uiRefs.btnQuickReset,
    handleQuickResetTap,
    { debounceMs: 350 }
  );

  bindSafeTap(uiRefs.btnStart, () => {
    startNewGame(true, false);
  });

  // デバッグ UI イベント接続（ENABLE_DEBUG_TOOLS === true の場合のみ実行）
  bindDebugControls();

  // 7) レスポンシブリサイズ監視開始
  bindLayoutListeners();

  // 8) ロード完了まで進行停止状態で 25m ステージを先行構築し、Layer 1 スピナーを維持したままループ開始
  initNewRunState(false, false);
  buildActiveStageScene();
  startMainLoop();

  // 9) 3D ロボットモデル（GLTF）を非同期ロードし、完了直後に初回 OP 付きで ST 1-1 を開始
  loadRobotCharacters(() => {
    isModelReady = true;
    startNewGame(true, true);
    handleLayoutResize();
    snapCameraToStage();
    renderScene();
    dismissLoaderSplash();
  });
}

// 動的 import() 経由では DOMContentLoaded 発火済みのため readyState で即時起動（第1章 1.4 厳守）
if (typeof document !== 'undefined') {
  if (document.readyState === 'complete' || document.readyState === 'interactive') {
    bootApplication();
  } else {
    document.addEventListener('DOMContentLoaded', bootApplication, { once: true });
  }
}