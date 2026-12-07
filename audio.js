/**
 * audio.js
 * @version v1.6 (Low-End Boss Stomp/Barrel Drop Fix, All-Coins Lead SFX & Scheduled Delay Support - Phase 4)
 * @changes
 *   - playBossStomp() の重低音ボディを 132Hz → 64Hz＋倍音パンチ 196Hz → 84Hz、playBarrelDrop() を 175Hz → 105Hz へ修正し、高音折り返しバグの原因となっていた computeBodyFreq() / LOW_BODY_FOLD_HZ を削除
 *   - ALL COINS +600! 専用主役 SE playAllCoins()（C6→E6→G6→C7・gain 0.22〜0.24・ダッキング付き）を新設し、MIN_INTERVAL_MS.allCoins および sound.playAllCoins を公開
 *   - playGameOver(delaySec = 0)・playClear(isLoopClear = false, delaySec = 0)・playBonus(delaySec = 0) へ Web Audio クロック基準の遅延再生パラメータを追加（pauseBgm() は即時実行）し、切れ際警告コメントを実定数へ整合
 *
 * Tier 1 基盤モジュール：GRAVITY iOS WebKit 最適化 Pure Web Audio API 動的音響エンジン
 */

import { clamp, safeFinite } from './constants.js?v=1';

/* ============================================================================
 * 1. 定数・音量設計・iPhone 内蔵スピーカー帯域チューニング
 * ========================================================================== */

const MASTER_GAIN_TARGET = 0.78;
const SAFE_EXP_FLOOR = 0.0001;
const CONTEXT_GRACE_MS = 300;
const ZOMBIE_WALL_WINDOW_MS = 180;
const ZOMBIE_MIN_AUDIO_ADVANCE_SEC = 0.001;
const MUTE_FADE_SEC = 0.015;
const MUTE_SUSPEND_DELAY_MS = 25;

/** iPhone 内蔵スピーカー最適化：耳障りな 2.5〜4kHz のピークを和らげるマスターローパス */
const MASTER_LOWPASS_HZ = 2850;

/** ペア／ソース別クールダウン（物理衝突の微振動連打を根絶） */
const PAIR_COOLDOWN_MS = 650;
const PAIR_MAP_PURGE_THRESHOLD = 200;

/** 連続発音密度の指数減衰時定数（ms） */
const DENSITY_DECAY_MS = 450;

/** 主役音発生後の脇役音ダッキング係数 */
const DUCKING_GAIN_MUL = 0.35;

/** 8bit BGM Lookahead スケジューラ定数（バックグラウンド復帰バースト防止ガード付） */
const BGM_SCHEDULER_TICK_MS = 40;
const BGM_LOOKAHEAD_SEC = 0.12;
const BGM_CATCHUP_THRESHOLD_SEC = 0.15;
const BGM_CATCHUP_SNAP_SEC = 0.04;
const BGM_WARN_TEMPO_MUL = 1.08;
const BGM_WARN_PITCH_MUL = 1.059463; // 半音上げ予告（2^(1/12)）

/** 種別最小発音間隔（ms） */
const MIN_INTERVAL_MS = Object.freeze({
  jump: 60,
  punch: 70,
  barrelDrop: 45,
  smash: 55,
  clang: 65,
  stomp: 60,
  bonus: 45,
  powerUp: 120,
  hurt: 120,
  fallDamage: 120,
  rivetPull: 70,
  conveyorWarn: 110,
  clear: 200,
  gameOver: 200,
  step: 90,
  jackBounce: 55,
  jackDrop: 140,
  bossFall: 260,
  heartBreak: 180,
  bossStomp: 120,
  bossClimb: 110,
  timeWarn: 240,
  helpCall: 180,
  loopCelebrate: 220,
  allCoins: 200
});

/**
 * 完全オリジナル 1981年アーケード風 8bit BGM シーケンス定義（8分音符×32ステップ＝4小節展開）
 * - 通常4面は「余白のある低音ベース・オスティナート主体＋控えめな矩形波モチーフ＋軽量8bitドラム」
 * - ハイパー専用曲は 168 BPM の高揚感あるアップテンポ・ドライブ構成
 * - drum 定義：0=休符 / 1=キック / 2=スネア / 3=ハイハット
 */
const BGM_TRACKS = Object.freeze({
  // 25m IRON GIRDERS（132 BPM：半音階ウォーキングベース＋4小節フレーズ展開）
  stage_0: Object.freeze({
    bpm: 132,
    bassGain: 0.09,
    leadGain: 0.048,
    drumGain: 0.042,
    bassType: 'triangle',
    leadType: 'square',
    bass: Object.freeze([
      164.81, 0, 196.00, 207.65, 220.00, 0, 196.00, 0,
      164.81, 0, 174.61, 185.00, 196.00, 0, 185.00, 0,
      164.81, 0, 196.00, 207.65, 246.94, 0, 220.00, 0,
      196.00, 0, 185.00, 174.61, 164.81, 0, 146.83, 0
    ]),
    lead: Object.freeze([
      0, 0, 0, 0, 440.00, 0, 392.00, 0,
      0, 0, 0, 0, 493.88, 0, 392.00, 0,
      0, 0, 392.00, 0, 523.25, 0, 493.88, 0,
      440.00, 0, 392.00, 0, 329.63, 0, 0, 0
    ]),
    drum: Object.freeze([
      1, 0, 3, 0, 2, 0, 3, 0,
      1, 0, 3, 0, 2, 0, 3, 3,
      1, 0, 3, 0, 2, 0, 3, 0,
      1, 0, 1, 0, 2, 0, 2, 0
    ])
  }),
  // 50m CONVEYOR FACTORY（134 BPM：機械的シンコペーションベース＋工場ビープ4小節展開）
  stage_1: Object.freeze({
    bpm: 134,
    bassGain: 0.09,
    leadGain: 0.048,
    drumGain: 0.042,
    bassType: 'triangle',
    leadType: 'square',
    bass: Object.freeze([
      174.61, 0, 220.00, 0, 174.61, 207.65, 220.00, 0,
      196.00, 0, 233.08, 0, 220.00, 0, 174.61, 0,
      174.61, 0, 220.00, 0, 261.63, 0, 233.08, 0,
      220.00, 0, 196.00, 174.61, 164.81, 0, 196.00, 0
    ]),
    lead: Object.freeze([
      0, 0, 523.25, 0, 0, 0, 440.00, 0,
      0, 0, 587.33, 0, 0, 523.25, 0, 0,
      0, 0, 523.25, 0, 659.25, 0, 587.33, 0,
      0, 523.25, 0, 440.00, 392.00, 0, 0, 0
    ]),
    drum: Object.freeze([
      1, 3, 0, 3, 2, 0, 3, 0,
      1, 3, 0, 1, 2, 0, 3, 0,
      1, 3, 0, 3, 2, 0, 3, 3,
      1, 0, 2, 0, 1, 3, 2, 0
    ])
  }),
  // 75m ELEVATOR SHAFT（130 BPM：昇降アルペジオ＋弾むエレベーターベース4小節展開）
  stage_2: Object.freeze({
    bpm: 130,
    bassGain: 0.09,
    leadGain: 0.048,
    drumGain: 0.040,
    bassType: 'triangle',
    leadType: 'square',
    bass: Object.freeze([
      196.00, 0, 246.94, 0, 293.66, 0, 246.94, 0,
      220.00, 0, 261.63, 0, 293.66, 0, 220.00, 0,
      196.00, 0, 246.94, 0, 329.63, 0, 293.66, 0,
      261.63, 0, 246.94, 0, 220.00, 0, 196.00, 0
    ]),
    lead: Object.freeze([
      0, 0, 0, 392.00, 0, 493.88, 0, 0,
      0, 0, 0, 440.00, 0, 392.00, 0, 0,
      0, 0, 493.88, 0, 587.33, 0, 493.88, 0,
      0, 523.25, 0, 493.88, 440.00, 0, 0, 0
    ]),
    drum: Object.freeze([
      1, 0, 3, 0, 2, 0, 3, 0,
      1, 0, 3, 3, 2, 0, 3, 0,
      1, 0, 3, 0, 2, 0, 3, 0,
      1, 0, 3, 0, 2, 3, 2, 0
    ])
  }),
  // 100m RIVET TOWER（140 BPM：最終決戦の切迫マイナーリフ＋緊迫4小節展開）
  stage_3: Object.freeze({
    bpm: 140,
    bassGain: 0.092,
    leadGain: 0.050,
    drumGain: 0.045,
    bassType: 'triangle',
    leadType: 'square',
    bass: Object.freeze([
      220.00, 220.00, 0, 233.08, 261.63, 0, 233.08, 0,
      220.00, 0, 196.00, 220.00, 293.66, 0, 261.63, 0,
      220.00, 220.00, 0, 261.63, 293.66, 0, 261.63, 0,
      246.94, 0, 220.00, 196.00, 185.00, 0, 196.00, 0
    ]),
    lead: Object.freeze([
      0, 0, 523.25, 0, 0, 493.88, 0, 0,
      440.00, 0, 0, 0, 587.33, 0, 523.25, 0,
      0, 0, 659.25, 0, 0, 587.33, 0, 0,
      523.25, 0, 493.88, 0, 440.00, 0, 392.00, 0
    ]),
    drum: Object.freeze([
      1, 3, 1, 3, 2, 0, 3, 1,
      1, 3, 0, 3, 2, 0, 3, 3,
      1, 3, 1, 3, 2, 0, 3, 1,
      1, 0, 2, 3, 2, 1, 2, 0
    ])
  }),
  // HYPER POWER（168 BPM：高揚感のある高速32ステップ専用ループ・残りPOWER_UP_WARN_SEC(1.1秒)でピッチ＆テンポ上昇）
  hyper: Object.freeze({
    bpm: 168,
    bassGain: 0.095,
    leadGain: 0.055,
    drumGain: 0.050,
    bassType: 'triangle',
    leadType: 'square',
    bass: Object.freeze([
      261.63, 0, 329.63, 0, 392.00, 0, 329.63, 0,
      293.66, 0, 349.23, 0, 392.00, 0, 329.63, 0,
      261.63, 0, 329.63, 0, 392.00, 0, 440.00, 0,
      392.00, 0, 349.23, 0, 329.63, 0, 293.66, 0
    ]),
    lead: Object.freeze([
      523.25, 659.25, 783.99, 659.25, 880.00, 783.99, 659.25, 587.33,
      587.33, 698.46, 880.00, 698.46, 783.99, 659.25, 587.33, 659.25,
      523.25, 659.25, 783.99, 880.00, 1046.50, 880.00, 783.99, 659.25,
      880.00, 783.99, 698.46, 659.25, 587.33, 659.25, 783.99, 659.25
    ]),
    drum: Object.freeze([
      1, 3, 2, 3, 1, 3, 2, 3,
      1, 3, 2, 3, 1, 1, 2, 3,
      1, 3, 2, 3, 1, 3, 2, 3,
      1, 3, 2, 1, 2, 3, 2, 2
    ])
  })
});

/* ============================================================================
 * 2. 内部ステート（単一 AudioContext ＆ 5経路復旧監視 ＆ BGM スケジューラ）
 * ========================================================================== */

let audioCtx = null;
let masterGain = null;
let masterFilter = null;
let masterCompressor = null;
let noiseBuffer = null;
let silentUnlockBuffer = null;

let soundEnabled = false; // 第6章 6.1 ＆ 設計書 v2.1 準拠：起動時デフォルト OFF
let needsAudioRecovery = false;
let pendingTouchendUnlock = false;
let contextCreatedAtMs = 0;
let muteFadeToken = 0;

/** ゾンビ AudioContext 監視（経路 5） */
let lastZombieCheckWallMs = 0;
let lastZombieAudioTimeSec = 0;

/** スロットリング・密度・ダッキング状態 */
const lastPlayedByType = Object.create(null);
const pairCooldownMap = new Map();
let collisionDensity = 0;
let lastDensityWallMs = 0;
let duckingUntilWallMs = 0;
let stepParity = 0;
let bossClimbParity = 0;

/** 持続ループ管理用セット（拡張・離脱時一括停止用） */
const activeLoopHandles = new Set();

/** 8bit BGM スケジューラ内部ステート */
const bgmState = {
  desiredActive: false,
  stageIndex: 0,
  isPower: false,
  isPowerWarn: false,
  currentTrackKey: null,
  stepIndex: 0,
  nextNoteTime: 0,
  timerId: null
};

/** 外部リスナー多重登録防止フラグ */
let recoveryListenersBound = false;

/* ============================================================================
 * 3. 低レベル Web Audio ヘルパー（バッファキャッシュ・安全ランプ・ノード解放）
 * ========================================================================== */

/**
 * AudioContext コンストラクタ取得
 * @returns {typeof AudioContext|null}
 */
function getAudioContextCtor() {
  if (typeof window === 'undefined') return null;
  return window.AudioContext || window.webkitAudioContext || null;
}

/**
 * 現在時刻（ms）を安全に取得
 * @returns {number}
 */
function nowWallMs() {
  return (typeof performance !== 'undefined' && typeof performance.now === 'function')
    ? performance.now()
    : Date.now();
}

/**
 * 1 サンプル無音バッファをキャッシュ生成し同期再生（iOS WebKit ハードアンロック）
 * @param {AudioContext} ctx
 */
function playSilentUnlockBuffer(ctx) {
  if (!ctx) return;
  try {
    if (!silentUnlockBuffer || silentUnlockBuffer.sampleRate !== ctx.sampleRate) {
      silentUnlockBuffer = ctx.createBuffer(1, 1, ctx.sampleRate || 44100);
    }
    const src = ctx.createBufferSource();
    src.buffer = silentUnlockBuffer;
    src.connect(ctx.destination);
    src.onended = () => {
      try { src.disconnect(); } catch (_e) {}
    };
    src.start(0);
  } catch (_err) {
    // 非対応・状態異常時は無視して継続
  }
}

/**
 * ホワイトノイズ AudioBuffer を AudioContext ごとに1回だけ生成して再利用
 * @param {AudioContext} ctx
 * @returns {AudioBuffer|null}
 */
function getCachedNoiseBuffer(ctx) {
  if (!ctx) return null;
  if (noiseBuffer && noiseBuffer.sampleRate === ctx.sampleRate) {
    return noiseBuffer;
  }
  try {
    const sampleRate = ctx.sampleRate || 44100;
    const length = Math.floor(sampleRate * 0.6);
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    noiseBuffer = buffer;
    return noiseBuffer;
  } catch (_err) {
    return null;
  }
}

/**
 * 指数ランプの安全目標値ガード（0以下による RangeError を完全防止）
 * @param {number} val
 * @returns {number}
 */
function safeExpVal(val) {
  const v = safeFinite(val, SAFE_EXP_FLOOR);
  return v < SAFE_EXP_FLOOR ? SAFE_EXP_FLOOR : v;
}

/**
 * 複数ノードをまとめて安全に disconnect する終了コールバック生成
 * @param {Array<AudioNode>} nodes
 * @returns {() => void}
 */
function createDisconnectHandler(nodes) {
  return () => {
    for (let i = 0; i < nodes.length; i++) {
      try {
        if (nodes[i] && typeof nodes[i].disconnect === 'function') {
          nodes[i].disconnect();
        }
      } catch (_e) {}
    }
  };
}

/**
 * 単発オシレータ発音ヘルパー（自動 disconnect・指数ランプ安全ガード付き）
 * @param {AudioContext} ctx
 * @param {AudioNode} dest
 * @param {object} opts
 */
function scheduleTone(ctx, dest, opts) {
  const startTime = Math.max(ctx.currentTime, safeFinite(opts.startTime, ctx.currentTime));
  const duration = Math.max(0.015, safeFinite(opts.duration, 0.12));
  const attack = Math.min(duration * 0.4, Math.max(0.002, safeFinite(opts.attack, 0.004)));
  const peakGain = clamp(safeFinite(opts.gain, 0.2), SAFE_EXP_FLOOR, 1.0);
  const startFreq = Math.max(60, safeFinite(opts.freq, 440));
  const endFreq = opts.endFreq !== undefined ? Math.max(60, safeFinite(opts.endFreq, startFreq)) : startFreq;

  const osc = ctx.createOscillator();
  const gainNode = ctx.createGain();
  osc.type = opts.type || 'triangle';

  osc.frequency.setValueAtTime(startFreq, startTime);
  if (Math.abs(endFreq - startFreq) > 0.5) {
    osc.frequency.exponentialRampToValueAtTime(safeExpVal(endFreq), startTime + duration);
  }

  gainNode.gain.setValueAtTime(SAFE_EXP_FLOOR, startTime);
  gainNode.gain.linearRampToValueAtTime(peakGain, startTime + attack);
  gainNode.gain.exponentialRampToValueAtTime(SAFE_EXP_FLOOR, startTime + duration);

  const nodes = [osc, gainNode];
  if (opts.filterFreq && opts.filterFreq > 0) {
    const filter = ctx.createBiquadFilter();
    filter.type = opts.filterType || 'lowpass';
    filter.frequency.setValueAtTime(clamp(opts.filterFreq, 120, 8000), startTime);
    if (opts.filterQ) filter.Q.setValueAtTime(clamp(opts.filterQ, 0.2, 12), startTime);
    osc.connect(filter);
    filter.connect(gainNode);
    nodes.push(filter);
  } else {
    osc.connect(gainNode);
  }

  gainNode.connect(dest);
  osc.onended = createDisconnectHandler(nodes);
  osc.start(startTime);
  osc.stop(startTime + duration + 0.012);
}

/**
 * 単発ノイズバースト発音ヘルパー（キャッシュ済みノイズバッファ使用・自動 disconnect）
 * @param {AudioContext} ctx
 * @param {AudioNode} dest
 * @param {object} opts
 */
function scheduleNoise(ctx, dest, opts) {
  const buf = getCachedNoiseBuffer(ctx);
  if (!buf) return;

  const startTime = Math.max(ctx.currentTime, safeFinite(opts.startTime, ctx.currentTime));
  const duration = Math.max(0.015, Math.min(0.55, safeFinite(opts.duration, 0.12)));
  const attack = Math.min(duration * 0.35, Math.max(0.002, safeFinite(opts.attack, 0.003)));
  const peakGain = clamp(safeFinite(opts.gain, 0.18), SAFE_EXP_FLOOR, 1.0);

  const src = ctx.createBufferSource();
  src.buffer = buf;

  const filter = ctx.createBiquadFilter();
  filter.type = opts.filterType || 'bandpass';
  const fStart = clamp(safeFinite(opts.freq, 1200), 150, 5000);
  const fEnd = opts.endFreq !== undefined ? clamp(safeFinite(opts.endFreq, fStart), 150, 5000) : fStart;
  filter.frequency.setValueAtTime(fStart, startTime);
  if (Math.abs(fEnd - fStart) > 1) {
    filter.frequency.exponentialRampToValueAtTime(safeExpVal(fEnd), startTime + duration);
  }
  filter.Q.setValueAtTime(clamp(safeFinite(opts.q, 1.2), 0.3, 10), startTime);

  const gainNode = ctx.createGain();
  gainNode.gain.setValueAtTime(SAFE_EXP_FLOOR, startTime);
  gainNode.gain.linearRampToValueAtTime(peakGain, startTime + attack);
  gainNode.gain.exponentialRampToValueAtTime(SAFE_EXP_FLOOR, startTime + duration);

  src.connect(filter);
  filter.connect(gainNode);
  gainNode.connect(dest);

  const nodes = [src, filter, gainNode];
  src.onended = createDisconnectHandler(nodes);
  src.start(startTime);
  src.stop(startTime + duration + 0.012);
}

/* ============================================================================
 * 3.5 8bit オリジナル BGM Lookahead スケジューラ（4面別＋ハイパー専用曲）
 * ========================================================================== */

/**
 * BGM スケジューラタイマーを安全停止する内部ヘルパー
 * @param {boolean} [resetDesired=false] true で再生希望フラグも降ろす
 */
function stopBgmScheduler(resetDesired = false) {
  if (bgmState.timerId !== null && typeof window !== 'undefined') {
    window.clearInterval(bgmState.timerId);
    bgmState.timerId = null;
  }
  activeLoopHandles.delete(bgmLoopHandle);
  bgmState.nextNoteTime = 0;
  if (resetDesired) {
    bgmState.desiredActive = false;
  }
}

/** activeLoopHandles 登録用ハンドル（離脱・ミュート・コンテキスト再構築時に自動停止） */
const bgmLoopHandle = Object.freeze({
  stop() {
    stopBgmScheduler(false);
  }
});

/**
 * 1ステップ分の 8bit BGM ノート（ベース・リード・軽量8bitドラム）を Web Audio クロックへ先行予約
 * @param {AudioContext} ctx
 * @param {AudioNode} dest
 * @param {object} track
 * @param {number} stepIdx
 * @param {number} noteTime
 * @param {number} stepDur
 * @param {boolean} isWarn
 */
function scheduleBgmStep(ctx, dest, track, stepIdx, noteTime, stepDur, isWarn) {
  const pitchMul = isWarn ? BGM_WARN_PITCH_MUL : 1.0;
  const duckScale = Math.max(0.45, getSupportDuckingScale());

  const bassFreq = track.bass[stepIdx] || 0;
  if (bassFreq > 0) {
    scheduleTone(ctx, dest, {
      type: track.bassType || 'triangle',
      freq: bassFreq * pitchMul,
      endFreq: bassFreq * pitchMul,
      duration: Math.max(0.05, stepDur * 0.72),
      attack: 0.005,
      gain: track.bassGain * duckScale,
      filterFreq: 1450,
      startTime: noteTime
    });
  }

  const leadFreq = track.lead[stepIdx] || 0;
  if (leadFreq > 0) {
    scheduleTone(ctx, dest, {
      type: track.leadType || 'square',
      freq: leadFreq * pitchMul,
      endFreq: leadFreq * pitchMul,
      duration: Math.max(0.045, stepDur * (bgmState.isPower ? 0.58 : 0.64)),
      attack: 0.004,
      gain: track.leadGain * duckScale,
      filterFreq: 2100,
      startTime: noteTime
    });
  }

  const drumHit = track.drum ? (track.drum[stepIdx] || 0) : 0;
  if (drumHit > 0) {
    const drumBaseGain = safeFinite(track.drumGain, 0.042) * duckScale;
    if (drumHit === 1) {
      // 軽量 8bit キック（iPhone スピーカー再生帯域最適化）
      scheduleTone(ctx, dest, {
        type: 'triangle',
        freq: 175,
        endFreq: 82,
        duration: 0.055,
        attack: 0.002,
        gain: drumBaseGain * 1.45,
        filterFreq: 750,
        startTime: noteTime
      });
    } else if (drumHit === 2) {
      // 軽量 8bit スネア
      scheduleNoise(ctx, dest, {
        filterType: 'bandpass',
        freq: 1850,
        endFreq: 900,
        q: 1.1,
        duration: 0.048,
        attack: 0.002,
        gain: drumBaseGain * 1.05,
        startTime: noteTime
      });
    } else if (drumHit === 3) {
      // 軽量 8bit ハイハット
      scheduleNoise(ctx, dest, {
        filterType: 'highpass',
        freq: 2350,
        endFreq: 2350,
        q: 0.8,
        duration: 0.022,
        attack: 0.002,
        gain: drumBaseGain * 0.52,
        startTime: noteTime
      });
    }
  }
}

/**
 * 40ms 周期の Lookahead スケジューラ本体（バックグラウンド復帰バースト防止ガード付）
 */
function tickBgmScheduler() {
  if (!bgmState.desiredActive || !soundEnabled || (typeof document !== 'undefined' && document.hidden)) {
    stopBgmScheduler(false);
    return;
  }

  const a = getPlayableAudio();
  if (!a) {
    stopBgmScheduler(false);
    return;
  }

  const trackKey = bgmState.isPower ? 'hyper' : `stage_${bgmState.stageIndex}`;
  const track = BGM_TRACKS[trackKey] || BGM_TRACKS.stage_0;
  const isWarn = bgmState.isPower && bgmState.isPowerWarn;
  const effectiveBpm = track.bpm * (isWarn ? BGM_WARN_TEMPO_MUL : 1.0);
  const stepDur = (60.0 / effectiveBpm) * 0.5; // 8分音符ステップ

  const now = a.ctx.currentTime;
  // iOS バックグラウンド復帰時の遅延溜め込み同時発音（爆音バースト）を物理遮断
  if (!Number.isFinite(bgmState.nextNoteTime) || bgmState.nextNoteTime < now - BGM_CATCHUP_THRESHOLD_SEC) {
    bgmState.nextNoteTime = now + BGM_CATCHUP_SNAP_SEC;
  }

  let guardSteps = 0;
  while (bgmState.nextNoteTime < now + BGM_LOOKAHEAD_SEC && guardSteps < 4) {
    const stepLen = track.bass.length;
    const idx = ((bgmState.stepIndex % stepLen) + stepLen) % stepLen;
    scheduleBgmStep(a.ctx, a.dest, track, idx, bgmState.nextNoteTime, stepDur, isWarn);
    bgmState.stepIndex = (idx + 1) % stepLen;
    bgmState.nextNoteTime += stepDur;
    guardSteps += 1;
  }
}

/**
 * 8bit BGM を即座に一時停止・解放する（デバッグ一時停止・クリア・ゲームオーバー用）
 */
export function pauseBgm() {
  stopBgmScheduler(true);
}

/**
 * プレイ状態に応じて 8bit BGM（4面別アレンジ／ハイパー専用曲／残りPOWER_UP_WARN_SEC(1.1秒)警告）を同期制御する
 * @param {{active?: boolean, stageIndex?: number, isPower?: boolean, isPowerWarn?: boolean}} [opts]
 */
export function syncBgm(opts = {}) {
  const active = Boolean(opts && opts.active);
  const stageIdx = clamp(Math.floor(safeFinite(opts && opts.stageIndex, 0)), 0, 3);
  const isPower = Boolean(opts && opts.isPower);
  const isPowerWarn = Boolean(opts && opts.isPowerWarn);

  bgmState.desiredActive = active;
  bgmState.stageIndex = stageIdx;
  bgmState.isPower = isPower;
  bgmState.isPowerWarn = isPowerWarn;

  if (!active || !soundEnabled || (typeof document !== 'undefined' && document.hidden)) {
    stopBgmScheduler(false);
    return;
  }

  const a = getPlayableAudio();
  if (!a) {
    stopBgmScheduler(false);
    return;
  }

  const nextTrackKey = isPower ? 'hyper' : `stage_${stageIdx}`;
  if (bgmState.currentTrackKey !== nextTrackKey) {
    bgmState.currentTrackKey = nextTrackKey;
    bgmState.stepIndex = 0;
    bgmState.nextNoteTime = a.ctx.currentTime + 0.03;
  }

  if (bgmState.timerId === null && typeof window !== 'undefined') {
    bgmState.nextNoteTime = a.ctx.currentTime + BGM_CATCHUP_SNAP_SEC;
    activeLoopHandles.add(bgmLoopHandle);
    bgmState.timerId = window.setInterval(tickBgmScheduler, BGM_SCHEDULER_TICK_MS);
    tickBgmScheduler();
  }
}

/* ============================================================================
 * 4. 同期ハード初期化 ＆ マスターバス構築 ＆ 5経路自動復旧（第6章 6.1〜6.2）
 * ========================================================================== */

/**
 * 稼働中の持続音ループをすべて即座に停止・解放
 */
export function stopAllLoops() {
  activeLoopHandles.forEach((handle) => {
    try {
      if (handle && typeof handle.stop === 'function') {
        handle.stop();
      }
    } catch (_e) {}
  });
  activeLoopHandles.clear();
}

/**
 * 同期ハード初期化：旧 AudioContext を非同期破棄し、新規コンテキスト＋マスターバスを同期構築
 * ※必ずユーザー操作（touchstart / mousedown / click）の同期スタック内から呼ぶこと
 * @param {boolean} playConfirmTone ON ボタン押下時の専用確認音を鳴らすか
 * @returns {boolean}
 */
function hardInitAudioContext(playConfirmTone = false) {
  const Ctor = getAudioContextCtor();
  if (!Ctor) return false;

  muteFadeToken += 1;
  stopAllLoops();

  // 旧コンテキストは await せず非同期 close() で即座に手放す
  const oldCtx = audioCtx;
  audioCtx = null;
  masterGain = null;
  masterFilter = null;
  masterCompressor = null;
  noiseBuffer = null;
  silentUnlockBuffer = null;

  if (oldCtx) {
    try {
      oldCtx.onstatechange = null;
      if (oldCtx.state !== 'closed') {
        oldCtx.close().catch(() => {});
      }
    } catch (_e) {}
  }

  try {
    const ctx = new Ctor();
    const gain = ctx.createGain();
    const lowpass = ctx.createBiquadFilter();
    const compressor = ctx.createDynamicsCompressor();

    gain.gain.setValueAtTime(MASTER_GAIN_TARGET, ctx.currentTime);

    // iPhone 内蔵スピーカーの刺さる高域を抑える穏やかなローパス
    lowpass.type = 'lowpass';
    lowpass.frequency.setValueAtTime(MASTER_LOWPASS_HZ, ctx.currentTime);
    lowpass.Q.setValueAtTime(0.7, ctx.currentTime);

    // 同時多発音による音割れを防ぐソフトリミッター
    compressor.threshold.setValueAtTime(-10, ctx.currentTime);
    compressor.knee.setValueAtTime(14, ctx.currentTime);
    compressor.ratio.setValueAtTime(6, ctx.currentTime);
    compressor.attack.setValueAtTime(0.004, ctx.currentTime);
    compressor.release.setValueAtTime(0.14, ctx.currentTime);

    gain.connect(lowpass);
    lowpass.connect(compressor);
    compressor.connect(ctx.destination);

    audioCtx = ctx;
    masterGain = gain;
    masterFilter = lowpass;
    masterCompressor = compressor;

    const nowMs = nowWallMs();
    contextCreatedAtMs = nowMs;
    lastZombieCheckWallMs = nowMs;
    lastZombieAudioTimeSec = ctx.currentTime;
    needsAudioRecovery = false;

    // 経路 4：onstatechange による interrupted / suspended 即検知（300ms グレース保護付き）
    ctx.onstatechange = () => {
      if (audioCtx !== ctx || !soundEnabled) return;
      const elapsedSinceCreate = nowWallMs() - contextCreatedAtMs;
      if (elapsedSinceCreate < CONTEXT_GRACE_MS) return;
      if (ctx.state === 'interrupted' || ctx.state === 'suspended') {
        needsAudioRecovery = true;
      }
    };

    // 同期 resume() ＆ 1サンプル無音バッファ再生で iOS WebKit ハードアンロック
    if (ctx.state !== 'running') {
      ctx.resume().catch(() => {});
    }
    playSilentUnlockBuffer(ctx);

    // ON ボタン直後の確認音のみ、同期ハード初期化内から専用再生
    if (playConfirmTone) {
      const t = ctx.currentTime + 0.005;
      scheduleTone(ctx, gain, { type: 'triangle', freq: 587.33, endFreq: 587.33, duration: 0.07, gain: 0.22, startTime: t });
      scheduleTone(ctx, gain, { type: 'triangle', freq: 880.0, endFreq: 880.0, duration: 0.11, gain: 0.24, startTime: t + 0.055 });
    }

    return true;
  } catch (err) {
    console.warn('[Audio] Hard init failed:', err);
    return false;
  }
}

/**
 * ゾンビ AudioContext 監視（経路 5：running 扱いなのに currentTime が進まない無音バグ検知）
 * ※非ジェスチャー内では再構築せず、フラグのみ立てて次回タッチで安全復旧させる
 */
function checkZombieContext() {
  if (!audioCtx || !soundEnabled) return;
  const nowMs = nowWallMs();
  if (nowMs - contextCreatedAtMs < CONTEXT_GRACE_MS) {
    lastZombieCheckWallMs = nowMs;
    lastZombieAudioTimeSec = audioCtx.currentTime;
    return;
  }

  if (audioCtx.state !== 'running') return;

  const wallElapsed = nowMs - lastZombieCheckWallMs;
  if (wallElapsed >= ZOMBIE_WALL_WINDOW_MS) {
    const audioAdvance = audioCtx.currentTime - lastZombieAudioTimeSec;
    lastZombieCheckWallMs = nowMs;
    lastZombieAudioTimeSec = audioCtx.currentTime;
    if (audioAdvance < ZOMBIE_MIN_AUDIO_ADVANCE_SEC) {
      needsAudioRecovery = true;
    }
  }
}

/**
 * 通常効果音用の発音可能ゲート（第6章 6.1 厳守）
 * suspended / interrupted 中は resume() を試行しつつ必ず null を返して発音予約を完全遮断する
 * @returns {{ctx: AudioContext, dest: GainNode}|null}
 */
function getPlayableAudio() {
  if (!soundEnabled || !audioCtx || !masterGain) return null;

  checkZombieContext();
  if (needsAudioRecovery) return null;

  if (audioCtx.state !== 'running') {
    const elapsedSinceCreate = nowWallMs() - contextCreatedAtMs;
    if (elapsedSinceCreate >= CONTEXT_GRACE_MS) {
      needsAudioRecovery = true;
    }
    try {
      audioCtx.resume().catch(() => {});
    } catch (_e) {}
    return null;
  }

  return { ctx: audioCtx, dest: masterGain };
}

/**
 * 1段目キャプチャ先行リカバリ（touchstart / mousedown）
 * 音量ボタン自身は除外し、ゲーム操作より先にハード再構築を実行
 * @param {Event} e
 */
function handleCapturePointerStart(e) {
  if (!soundEnabled) return;
  const target = e && e.target && typeof e.target.closest === 'function' ? e.target : null;
  if (target && target.closest('[data-audio-toggle="true"]')) return;

  const nowMs = nowWallMs();
  const inGrace = (nowMs - contextCreatedAtMs) < CONTEXT_GRACE_MS;

  if (!audioCtx || needsAudioRecovery || (!inGrace && audioCtx.state !== 'running')) {
    hardInitAudioContext(false);
    pendingTouchendUnlock = true;
  } else if (audioCtx.state !== 'running') {
    try { audioCtx.resume().catch(() => {}); } catch (_e) {}
    pendingTouchendUnlock = true;
  }
}

/**
 * 2段目キャプチャ先行リカバリ（touchend / click）
 * User Activation が最も通りやすい終了瞬間に既存 Context を壊さずダメ押しアンロック
 * @param {Event} e
 */
function handleCapturePointerEnd(e) {
  if (!soundEnabled || !pendingTouchendUnlock) return;
  const target = e && e.target && typeof e.target.closest === 'function' ? e.target : null;
  if (target && target.closest('[data-audio-toggle="true"]')) return;

  pendingTouchendUnlock = false;
  if (!audioCtx) return;
  try {
    if (audioCtx.state !== 'running') {
      audioCtx.resume().catch(() => {});
    }
    playSilentUnlockBuffer(audioCtx);
    if (masterGain) {
      masterGain.gain.cancelScheduledValues(audioCtx.currentTime);
      masterGain.gain.setValueAtTime(MASTER_GAIN_TARGET, audioCtx.currentTime);
    }
  } catch (_err) {}
}

/**
 * 経路 1〜3：離脱（hidden / pagehide / blur）と復帰（visible / pageshow / focus）の監視
 */
function markBackgroundSuspended() {
  stopAllLoops();
  if (soundEnabled) {
    needsAudioRecovery = true;
  }
}

function attemptForegroundResume() {
  if (!soundEnabled || !audioCtx) return;
  try {
    if (audioCtx.state !== 'running') {
      audioCtx.resume().catch(() => {});
    }
  } catch (_e) {}
}

/**
 * iOS WebKit 5経路自動復旧イベントを単一登録
 */
export function bindAudioRecoveryEvents() {
  if (recoveryListenersBound || typeof window === 'undefined' || typeof document === 'undefined') return;
  recoveryListenersBound = true;

  // 経路 1：visibilitychange
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      markBackgroundSuspended();
    } else {
      attemptForegroundResume();
    }
  });

  // 経路 2：pagehide / pageshow
  window.addEventListener('pagehide', markBackgroundSuspended);
  window.addEventListener('pageshow', attemptForegroundResume);

  // 経路 3：blur / focus
  window.addEventListener('blur', markBackgroundSuspended);
  window.addEventListener('focus', attemptForegroundResume);

  // 2段構えキャプチャ先行リカバリ（{ capture: true, passive: true }）
  window.addEventListener('touchstart', handleCapturePointerStart, { capture: true, passive: true });
  window.addEventListener('mousedown', handleCapturePointerStart, { capture: true, passive: true });
  window.addEventListener('touchend', handleCapturePointerEnd, { capture: true, passive: true });
  window.addEventListener('click', handleCapturePointerEnd, { capture: true, passive: true });
}

/* ============================================================================
 * 5. スロットリング・ペア別クールダウン・密度減衰・主役優先ダッキング（第6章 6.3）
 * ========================================================================== */

/**
 * 種別最小間隔スロットリング判定
 * @param {string} type
 * @returns {boolean} 再生許可なら true
 */
function allowByTypeInterval(type) {
  const nowMs = nowWallMs();
  const minGap = MIN_INTERVAL_MS[type] || 50;
  const prev = lastPlayedByType[type] || 0;
  if (nowMs - prev < minGap) return false;
  lastPlayedByType[type] = nowMs;
  return true;
}

/**
 * ペア／ソース別クールダウン（Map サイズ 200 超で期限切れ自動パージ）
 * @param {string|null|undefined} pairKey
 * @param {number} cooldownMs
 * @returns {boolean}
 */
function allowByPairCooldown(pairKey, cooldownMs = PAIR_COOLDOWN_MS) {
  if (!pairKey) return true;
  const nowMs = nowWallMs();

  if (pairCooldownMap.size > PAIR_MAP_PURGE_THRESHOLD) {
    pairCooldownMap.forEach((expireMs, key) => {
      if (expireMs <= nowMs) {
        pairCooldownMap.delete(key);
      }
    });
  }

  const until = pairCooldownMap.get(pairKey) || 0;
  if (nowMs < until) return false;
  pairCooldownMap.set(pairKey, nowMs + cooldownMs);
  return true;
}

/**
 * 連続発音密度を更新し、聴覚疲労を防ぐ音量スケール（0.45〜1.0）を返す
 * @returns {number}
 */
function computeDensityGainScale() {
  const nowMs = nowWallMs();
  const dtMs = Math.max(0, nowMs - lastDensityWallMs);
  lastDensityWallMs = nowMs;
  collisionDensity = collisionDensity * Math.exp(-dtMs / DENSITY_DECAY_MS) + 1;
  return clamp(1 / (1 + Math.max(0, collisionDensity - 1.5) * 0.22), 0.45, 1.0);
}

/**
 * 主役音再生時に脇役音ダッキング窓を設定
 * @param {number} durationMs
 */
function triggerLeadDucking(durationMs = 240) {
  const target = nowWallMs() + durationMs;
  if (target > duckingUntilWallMs) {
    duckingUntilWallMs = target;
  }
}

/**
 * 脇役音用のダッキング音量係数を取得
 * @returns {number}
 */
function getSupportDuckingScale() {
  return nowWallMs() < duckingUntilWallMs ? DUCKING_GAIN_MUL : 1.0;
}

/* ============================================================================
 * 6. 公開コントロール API（初期OFF・15msフェードミュート・切替）
 * ========================================================================== */

/**
 * 現在の音量有効状態を取得
 * @returns {boolean}
 */
export function isSoundEnabled() {
  return soundEnabled;
}

/**
 * 音量 ON / OFF を安全に切替（ON は同期ハード初期化、OFF は 15ms 線形フェード→25ms後 suspend）
 * @param {boolean} enabled
 * @returns {boolean} 切替後の状態
 */
export function setSoundEnabled(enabled) {
  const next = Boolean(enabled);
  if (next === soundEnabled) {
    if (next && (!audioCtx || needsAudioRecovery || audioCtx.state !== 'running')) {
      hardInitAudioContext(false);
    }
    return soundEnabled;
  }

  soundEnabled = next;
  muteFadeToken += 1;
  const currentToken = muteFadeToken;

  if (soundEnabled) {
    needsAudioRecovery = false;
    pendingTouchendUnlock = false;
    hardInitAudioContext(true);
  } else {
    stopAllLoops();
    needsAudioRecovery = false;
    pendingTouchendUnlock = false;
    const ctx = audioCtx;
    const gain = masterGain;
    if (ctx && gain) {
      try {
        const now = ctx.currentTime;
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(Math.max(SAFE_EXP_FLOOR, gain.gain.value), now);
        gain.gain.linearRampToValueAtTime(SAFE_EXP_FLOOR, now + MUTE_FADE_SEC);
      } catch (_e) {}

      window.setTimeout(() => {
        if (muteFadeToken !== currentToken || soundEnabled) return;
        if (audioCtx === ctx && ctx.state === 'running') {
          try {
            ctx.suspend().catch(() => {});
          } catch (_e) {}
        }
      }, MUTE_SUSPEND_DELAY_MS);
    }
  }

  return soundEnabled;
}

/**
 * 音量トグル（音量ボタンの安全タップハンドラから同期呼び出し）
 * @returns {boolean} 切替後の soundEnabled
 */
export function toggleSound() {
  return setSoundEnabled(!soundEnabled);
}

/**
 * リトライ・ステージ切替時の音響内部状態クリーンアップ
 */
export function resetAudioRuntime() {
  stopAllLoops();
  bgmState.currentTrackKey = null;
  bgmState.stepIndex = 0;
  bgmState.nextNoteTime = 0;
  pairCooldownMap.clear();
  collisionDensity = 0;
  duckingUntilWallMs = 0;
  stepParity = 0;
  bossClimbParity = 0;
}

/* ============================================================================
 * 7. 全25種 動的波形合成効果音（レトロポップ × iPhoneスピーカー最適化）
 * ========================================================================== */

/** 1) ジャンプ */
export function playJump() {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('jump')) return;
  const t = a.ctx.currentTime;
  scheduleTone(a.ctx, a.dest, { type: 'triangle', freq: 330, endFreq: 740, duration: 0.13, gain: 0.24, startTime: t });
  scheduleTone(a.ctx, a.dest, { type: 'sine', freq: 523.25, endFreq: 880, duration: 0.10, gain: 0.12, startTime: t + 0.03 });
}

/** 2) パンチ（素振り・打撃初動） */
export function playPunch() {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('punch')) return;
  const t = a.ctx.currentTime;
  const scale = computeDensityGainScale();
  scheduleNoise(a.ctx, a.dest, { filterType: 'bandpass', freq: 1450, endFreq: 520, q: 1.4, duration: 0.08, gain: 0.22 * scale, startTime: t });
  scheduleTone(a.ctx, a.dest, { type: 'square', freq: 240, endFreq: 135, duration: 0.075, gain: 0.16 * scale, filterFreq: 950, startTime: t });
}

/** 3) タル着地（脇役音・ペア別クールダウン＆ダッキング対応） */
export function playBarrelDrop(sourceKey = null) {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('barrelDrop') || !allowByPairCooldown(sourceKey)) return;
  const t = a.ctx.currentTime;
  const mul = computeDensityGainScale() * getSupportDuckingScale();
  scheduleTone(a.ctx, a.dest, { type: 'triangle', freq: 175, endFreq: 105, duration: 0.09, gain: 0.20 * mul, startTime: t });
  scheduleNoise(a.ctx, a.dest, { filterType: 'lowpass', freq: 880, endFreq: 380, q: 0.9, duration: 0.06, gain: 0.14 * mul, startTime: t });
}

/** 4) 粉砕（木タル・木箱・敵・ハイパー撃破：主役音） */
export function playSmash() {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('smash')) return;
  triggerLeadDucking(220);
  const t = a.ctx.currentTime;
  const scale = computeDensityGainScale();
  scheduleNoise(a.ctx, a.dest, { filterType: 'bandpass', freq: 1800, endFreq: 420, q: 1.0, duration: 0.14, gain: 0.28 * scale, startTime: t });
  scheduleTone(a.ctx, a.dest, { type: 'sawtooth', freq: 280, endFreq: 140, duration: 0.10, gain: 0.18 * scale, filterFreq: 1200, startTime: t });
  scheduleTone(a.ctx, a.dest, { type: 'triangle', freq: 523.25, endFreq: 783.99, duration: 0.11, gain: 0.20 * scale, startTime: t + 0.025 });
}

/** 5) 鉄カン（通常パンチで鉄タルに弾かれた時の金属音） */
export function playClang() {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('clang')) return;
  const t = a.ctx.currentTime;
  scheduleTone(a.ctx, a.dest, { type: 'square', freq: 1174.66, endFreq: 1120, duration: 0.09, gain: 0.15, filterFreq: 2400, startTime: t });
  scheduleTone(a.ctx, a.dest, { type: 'triangle', freq: 1760.0, endFreq: 1680, duration: 0.12, gain: 0.16, startTime: t + 0.008 });
}

/** 6) 踏みつけ（巡回敵ストンプ：主役音） */
export function playStomp() {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('stomp')) return;
  triggerLeadDucking(180);
  const t = a.ctx.currentTime;
  scheduleTone(a.ctx, a.dest, { type: 'triangle', freq: 440, endFreq: 660, duration: 0.075, gain: 0.24, startTime: t });
  scheduleTone(a.ctx, a.dest, { type: 'triangle', freq: 660, endFreq: 987.77, duration: 0.12, gain: 0.24, startTime: t + 0.055 });
}

/** 7) ボーナス（タル飛び越え・コイン取得・任意遅延再生対応） */
export function playBonus(delaySec = 0) {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('bonus')) return;
  const safeDelay = clamp(safeFinite(delaySec, 0), 0, 2.0);
  const t = a.ctx.currentTime + safeDelay;
  const scale = computeDensityGainScale();
  scheduleTone(a.ctx, a.dest, { type: 'triangle', freq: 880.0, endFreq: 880.0, duration: 0.075, gain: 0.20 * scale, startTime: t });
  scheduleTone(a.ctx, a.dest, { type: 'triangle', freq: 1318.51, endFreq: 1318.51, duration: 0.14, gain: 0.22 * scale, startTime: t + 0.055 });
}

/** 8) ハイパー電池取得（無敵パワーアップ：主役音） */
export function playPowerUp() {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('powerUp')) return;
  triggerLeadDucking(320);
  const t = a.ctx.currentTime;
  const freqs = [523.25, 659.25, 783.99, 1046.5, 1318.51];
  for (let i = 0; i < freqs.length; i++) {
    scheduleTone(a.ctx, a.dest, {
      type: i === freqs.length - 1 ? 'square' : 'triangle',
      freq: freqs[i],
      endFreq: freqs[i],
      duration: i === freqs.length - 1 ? 0.20 : 0.09,
      gain: i === freqs.length - 1 ? 0.18 : 0.22,
      filterFreq: 2400,
      startTime: t + i * 0.055
    });
  }
}

/** 9) 被ダメージ（接触ダメージ：主役音） */
export function playHurt() {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('hurt')) return;
  triggerLeadDucking(260);
  const t = a.ctx.currentTime;
  scheduleTone(a.ctx, a.dest, { type: 'sawtooth', freq: 310, endFreq: 165, duration: 0.12, gain: 0.22, filterFreq: 1300, startTime: t });
  scheduleTone(a.ctx, a.dest, { type: 'square', freq: 220, endFreq: 145, duration: 0.15, gain: 0.18, filterFreq: 980, startTime: t + 0.08 });
}

/** 10) 落下ダメージ（高所落下・奈落落下からの1ダメージ復帰：主役音） */
export function playFallDamage() {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('fallDamage')) return;
  triggerLeadDucking(280);
  const t = a.ctx.currentTime;
  scheduleTone(a.ctx, a.dest, { type: 'triangle', freq: 520, endFreq: 175, duration: 0.24, gain: 0.24, startTime: t });
  scheduleNoise(a.ctx, a.dest, { filterType: 'lowpass', freq: 920, endFreq: 280, q: 1.0, duration: 0.12, gain: 0.20, startTime: t + 0.14 });
}

/** 11) 100m 杭抜き（重厚なボルト引き抜き＋達成チャイム：主役音） */
export function playRivetPull() {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('rivetPull')) return;
  triggerLeadDucking(220);
  const t = a.ctx.currentTime;
  scheduleTone(a.ctx, a.dest, { type: 'square', freq: 293.66, endFreq: 587.33, duration: 0.09, gain: 0.18, filterFreq: 1800, startTime: t });
  scheduleTone(a.ctx, a.dest, { type: 'triangle', freq: 739.99, endFreq: 1174.66, duration: 0.14, gain: 0.22, startTime: t + 0.06 });
}

/** 12) 50m コンベア反転警告（脇役音・ダッキング対象） */
export function playConveyorWarn() {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('conveyorWarn')) return;
  const t = a.ctx.currentTime;
  const mul = getSupportDuckingScale();
  scheduleTone(a.ctx, a.dest, { type: 'square', freq: 622.25, endFreq: 622.25, duration: 0.055, gain: 0.11 * mul, filterFreq: 1700, startTime: t });
  scheduleTone(a.ctx, a.dest, { type: 'square', freq: 466.16, endFreq: 466.16, duration: 0.065, gain: 0.11 * mul, filterFreq: 1700, startTime: t + 0.075 });
}

/** 13) ステージクリア／周回クリアファンファーレ（主役音・BGM即停止・任意遅延再生対応） */
export function playClear(isLoopClear = false, delaySec = 0) {
  pauseBgm();
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('clear')) return;
  triggerLeadDucking(360);
  const safeDelay = clamp(safeFinite(delaySec, 0), 0, 2.0);
  const t = a.ctx.currentTime + safeDelay;
  const notes = isLoopClear
    ? [
        [523.25, 0.00, 0.10],
        [659.25, 0.09, 0.10],
        [783.99, 0.18, 0.10],
        [1046.50, 0.28, 0.14],
        [783.99, 0.43, 0.10],
        [1046.50, 0.54, 0.16],
        [1318.51, 0.70, 0.28]
      ]
    : [
        [523.25, 0.00, 0.10],
        [659.25, 0.10, 0.10],
        [783.99, 0.20, 0.10],
        [1046.50, 0.32, 0.14],
        [783.99, 0.46, 0.10],
        [1046.50, 0.58, 0.24]
      ];

  for (let i = 0; i < notes.length; i++) {
    const [freq, offset, dur] = notes[i];
    scheduleTone(a.ctx, a.dest, {
      type: 'triangle',
      freq,
      endFreq: freq,
      duration: dur,
      gain: 0.24,
      startTime: t + offset
    });
  }
}

/** 14) ゲームオーバー終幕音（主役音・BGM即停止・任意遅延再生対応） */
export function playGameOver(delaySec = 0) {
  pauseBgm();
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('gameOver')) return;
  triggerLeadDucking(360);
  const safeDelay = clamp(safeFinite(delaySec, 0), 0, 2.0);
  const t = a.ctx.currentTime + safeDelay;
  const notes = [
    [392.00, 0.00, 0.15],
    [369.99, 0.16, 0.15],
    [349.23, 0.32, 0.16],
    [329.63, 0.50, 0.34]
  ];
  for (let i = 0; i < notes.length; i++) {
    const [freq, offset, dur] = notes[i];
    scheduleTone(a.ctx, a.dest, {
      type: 'triangle',
      freq,
      endFreq: i === notes.length - 1 ? freq * 0.94 : freq,
      duration: dur,
      gain: 0.23,
      startTime: t + offset
    });
  }
}

/** 15) 歩行・はしご昇降のリズミカル足音（脇役音・ダッキング対象） */
export function playStep(isLadder = false) {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('step')) return;
  const t = a.ctx.currentTime;
  const mul = getSupportDuckingScale();
  stepParity = (stepParity + 1) & 1;

  if (isLadder) {
    const f = stepParity === 0 ? 310 : 370;
    scheduleTone(a.ctx, a.dest, {
      type: 'triangle',
      freq: f,
      endFreq: f * 1.16,
      duration: 0.036,
      attack: 0.003,
      gain: 0.048 * mul,
      filterFreq: 1650,
      startTime: t
    });
  } else {
    const f = stepParity === 0 ? 195 : 228;
    scheduleTone(a.ctx, a.dest, {
      type: 'triangle',
      freq: f,
      endFreq: f * 0.82,
      duration: 0.038,
      attack: 0.003,
      gain: 0.045 * mul,
      filterFreq: 1200,
      startTime: t
    });
  }
}

/** 16) 75m バウンドジャッキ跳躍バネ音（脇役音・個体別クールダウン＆ダッキング対応） */
export function playJackBounce(sourceKey = null) {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('jackBounce') || !allowByPairCooldown(sourceKey, 260)) return;
  const t = a.ctx.currentTime;
  const mul = computeDensityGainScale() * getSupportDuckingScale();
  scheduleTone(a.ctx, a.dest, {
    type: 'triangle',
    freq: 245,
    endFreq: 570,
    duration: 0.095,
    attack: 0.003,
    gain: 0.15 * mul,
    filterFreq: 1900,
    startTime: t
  });
  scheduleTone(a.ctx, a.dest, {
    type: 'sine',
    freq: 460,
    endFreq: 720,
    duration: 0.07,
    attack: 0.003,
    gain: 0.08 * mul,
    startTime: t + 0.015
  });
}

/** 17) 75m バウンドジャッキ右端落下ピッチスライド音（脇役音・聴覚ガイド兼用） */
export function playJackDrop() {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('jackDrop')) return;
  const t = a.ctx.currentTime;
  const mul = getSupportDuckingScale();
  scheduleTone(a.ctx, a.dest, {
    type: 'triangle',
    freq: 740,
    endFreq: 210,
    duration: 0.26,
    attack: 0.004,
    gain: 0.14 * mul,
    filterFreq: 2000,
    startTime: t
  });
}

/** 18) 100m ボス大墜落ピッチスライド音（主役音） */
export function playBossFall() {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('bossFall')) return;
  triggerLeadDucking(420);
  const t = a.ctx.currentTime;
  scheduleTone(a.ctx, a.dest, {
    type: 'triangle',
    freq: 680,
    endFreq: 145,
    duration: 0.78,
    attack: 0.006,
    gain: 0.22,
    filterFreq: 1950,
    startTime: t
  });
  scheduleTone(a.ctx, a.dest, {
    type: 'sine',
    freq: 510,
    endFreq: 120,
    duration: 0.74,
    attack: 0.006,
    gain: 0.12,
    startTime: t + 0.02
  });
}

/** 19) クリア時ハート割れ演出用の切ない 8bit ひび割れ音（主役音） */
export function playHeartBreak() {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('heartBreak')) return;
  triggerLeadDucking(240);
  const t = a.ctx.currentTime;
  // ガラス／ハートに亀裂が入る軽いクラックノイズ
  scheduleNoise(a.ctx, a.dest, {
    filterType: 'bandpass',
    freq: 2400,
    endFreq: 950,
    q: 1.8,
    duration: 0.055,
    attack: 0.002,
    gain: 0.19,
    startTime: t
  });
  // 切ない8bit 下降フレーズ（割れ落ちる余韻）
  scheduleTone(a.ctx, a.dest, {
    type: 'square',
    freq: 659.25,
    endFreq: 523.25,
    duration: 0.09,
    attack: 0.003,
    gain: 0.14,
    filterFreq: 2100,
    startTime: t + 0.01
  });
  scheduleTone(a.ctx, a.dest, {
    type: 'triangle',
    freq: 493.88,
    endFreq: 349.23,
    duration: 0.18,
    attack: 0.004,
    gain: 0.20,
    filterFreq: 1850,
    startTime: t + 0.095
  });
  scheduleTone(a.ctx, a.dest, {
    type: 'triangle',
    freq: 349.23,
    endFreq: 261.63,
    duration: 0.22,
    attack: 0.004,
    gain: 0.18,
    filterFreq: 1650,
    startTime: t + 0.22
  });
}

/** 20) ボス専用重撃音（OP登場着地・クリア急襲着地・100m激突用：主役音） */
export function playBossStomp() {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('bossStomp')) return;
  triggerLeadDucking(260);
  const t = a.ctx.currentTime;
  scheduleTone(a.ctx, a.dest, {
    type: 'triangle',
    freq: 132,
    endFreq: 64,
    duration: 0.20,
    attack: 0.003,
    gain: 0.30,
    filterFreq: 920,
    startTime: t
  });
  scheduleTone(a.ctx, a.dest, {
    type: 'square',
    freq: 196,
    endFreq: 84,
    duration: 0.14,
    attack: 0.003,
    gain: 0.16,
    filterFreq: 680,
    startTime: t
  });
  scheduleNoise(a.ctx, a.dest, {
    filterType: 'lowpass',
    freq: 760,
    endFreq: 220,
    q: 0.9,
    duration: 0.16,
    attack: 0.002,
    gain: 0.24,
    startTime: t
  });
}

/** 21) クリア拉致時の巨体用 2 本脱出ハシゴ昇降重音（左右交互ピッチ） */
export function playBossClimb() {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('bossClimb')) return;
  const t = a.ctx.currentTime;
  bossClimbParity = (bossClimbParity + 1) & 1;
  const baseHz = bossClimbParity === 0 ? 168 : 196;
  scheduleTone(a.ctx, a.dest, {
    type: 'triangle',
    freq: baseHz,
    endFreq: baseHz * 1.15,
    duration: 0.075,
    attack: 0.003,
    gain: 0.17,
    filterFreq: 1150,
    startTime: t
  });
  scheduleNoise(a.ctx, a.dest, {
    filterType: 'bandpass',
    freq: 1300,
    endFreq: 740,
    q: 1.3,
    duration: 0.045,
    attack: 0.002,
    gain: 0.10,
    startTime: t
  });
}

/** 22) 残りボーナス時間 1000 以下の控えめ警告音（脇役音・ダッキング対象） */
export function playTimeWarn() {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('timeWarn')) return;
  const t = a.ctx.currentTime;
  const mul = getSupportDuckingScale();
  scheduleTone(a.ctx, a.dest, {
    type: 'square',
    freq: 987.77,
    endFreq: 987.77,
    duration: 0.045,
    attack: 0.003,
    gain: 0.075 * mul,
    filterFreq: 2050,
    startTime: t
  });
  scheduleTone(a.ctx, a.dest, {
    type: 'triangle',
    freq: 1174.66,
    endFreq: 1174.66,
    duration: 0.055,
    attack: 0.003,
    gain: 0.072 * mul,
    filterFreq: 2150,
    startTime: t + 0.055
  });
}

/** 23) 連れ去られ中のヒロイン助け呼び 8bit 効果音（高域・ダッキング無しで playBossClimb と立体共存） */
export function playHelpCall() {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('helpCall')) return;
  const t = a.ctx.currentTime;
  scheduleTone(a.ctx, a.dest, {
    type: 'triangle',
    freq: 880.0,
    endFreq: 987.77,
    duration: 0.075,
    attack: 0.004,
    gain: 0.15,
    filterFreq: 2400,
    startTime: t
  });
  scheduleTone(a.ctx, a.dest, {
    type: 'triangle',
    freq: 1174.66,
    endFreq: 1174.66,
    duration: 0.08,
    attack: 0.004,
    gain: 0.16,
    filterFreq: 2450,
    startTime: t + 0.075
  });
  scheduleTone(a.ctx, a.dest, {
    type: 'triangle',
    freq: 1046.50,
    endFreq: 1046.50,
    duration: 0.12,
    attack: 0.004,
    gain: 0.14,
    filterFreq: 2350,
    startTime: t + 0.155
  });
}

/** 24) 100m 6F 合流時の控えめ 3 音トライアングル和音チャイム（C6→E6→G6・ダッキング無し） */
export function playLoopCelebrate() {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('loopCelebrate')) return;
  const t = a.ctx.currentTime;
  scheduleTone(a.ctx, a.dest, {
    type: 'triangle',
    freq: 1046.50,
    endFreq: 1046.50,
    duration: 0.14,
    attack: 0.005,
    gain: 0.12,
    filterFreq: 2450,
    startTime: t
  });
  scheduleTone(a.ctx, a.dest, {
    type: 'triangle',
    freq: 1318.51,
    endFreq: 1318.51,
    duration: 0.16,
    attack: 0.005,
    gain: 0.125,
    filterFreq: 2500,
    startTime: t + 0.08
  });
  scheduleTone(a.ctx, a.dest, {
    type: 'triangle',
    freq: 1567.98,
    endFreq: 1567.98,
    duration: 0.28,
    attack: 0.005,
    gain: 0.13,
    filterFreq: 2550,
    startTime: t + 0.16
  });
}

/** 25) 初期配置コイン全回収（ALL COINS +600!）専用主役アルペジオ（C6→E6→G6→C7・ダッキング付き） */
export function playAllCoins() {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('allCoins')) return;
  triggerLeadDucking(320);
  const t = a.ctx.currentTime;
  const notes = [
    [1046.50, 0.00, 0.085, 0.22],
    [1318.51, 0.06, 0.085, 0.225],
    [1567.98, 0.12, 0.095, 0.23],
    [2093.00, 0.18, 0.22,  0.24]
  ];
  for (let i = 0; i < notes.length; i++) {
    const [freq, offset, dur, gain] = notes[i];
    scheduleTone(a.ctx, a.dest, {
      type: 'triangle',
      freq,
      endFreq: freq,
      duration: dur,
      attack: 0.004,
      gain,
      filterFreq: 2650,
      startTime: t + offset
    });
  }
}

/* ============================================================================
 * 8. 統合オブジェクトエクスポート（既存呼び出し規約との親和性確保）
 * ========================================================================== */

export const sound = Object.freeze({
  isEnabled: isSoundEnabled,
  setEnabled: setSoundEnabled,
  toggle: toggleSound,
  bindRecovery: bindAudioRecoveryEvents,
  stopAllLoops,
  resetRuntime: resetAudioRuntime,
  syncBgm,
  pauseBgm,
  playJump,
  playPunch,
  playBarrelDrop,
  playSmash,
  playClang,
  playStomp,
  playBonus,
  playPowerUp,
  playHurt,
  playFallDamage,
  playRivetPull,
  playConveyorWarn,
  playClear,
  playGameOver,
  playStep,
  playJackBounce,
  playJackDrop,
  playBossFall,
  playHeartBreak,
  playBossStomp,
  playBossClimb,
  playTimeWarn,
  playHelpCall,
  playLoopCelebrate,
  playAllCoins
});