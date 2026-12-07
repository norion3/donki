/**
 * constants.js
 * @version v1.15 (Stomp Reward Buff, High-Volt Can Scoring/Ratio & 75m Double-Jack Parameters - Phase 1)
 * @changes
 *   - SCORE_VALUES の STOMP_WALKER を 200 → 300（階層3）へ引き上げ、50m 高圧ブルー缶用 JUMP_HIGH_VOLT_CAN（100）・SMASH_HIGH_VOLT_CAN（400）を追加
 *   - LOOP_DIFFICULTY（L1〜L5）へ高圧ブルー缶出現率 highVoltCanRatio（0.18 / 0.24 / 0.29 / 0.34 / 0.38）を追加
 *   - LOOP_DIFFICULTY（L1〜L5）の 75m ジャッキ基準間隔 jackInterval を 2.75 / 2.45 / 2.20 / 1.98 / 1.80 へ調整し、2 個連続パターン用 doubleJackChance（0.30 / 0.38 / 0.45 / 0.52 / 0.58）・doubleJackDelay（0.68 / 0.65 / 0.62 / 0.59 / 0.56）を追加
 *
 * Tier 1 基盤モジュール：アプリケーション全体で共有する不変定数・環境判定・安全ユーティリティ
 */

/* ============================================================================
 * 1. 配信・キャッシュ統一・デバッグ遮断定数
 * ========================================================================== */

/** ESModule の ?v= クエリ統一バージョン（全モジュールで必ず同一値を使用） */
export const MODULE_VERSION = '1';

/** GitHub Pages 公開ベースURL（完全絶対URL・末尾スラッシュ必須） */
export const ASSET_BASE_URL = 'https://norion3.github.io/donki/';

/** 3Dロボットモデル GLTF URL（GitHub Pages ルート直下配置の自前モデル） */
export const ROBOT_GLTF_URL = `${ASSET_BASE_URL}robo_model.glb?v=${MODULE_VERSION}`;

/** デバッグ機能の3層遮断フラグ（本番リリース時は必ず false） */
export const ENABLE_DEBUG_TOOLS = true;

/* ============================================================================
 * 2. タワー寸法・カメラ・描画設定（iPhone縦画面 黄金比最適化）
 * ========================================================================== */

/** ステージ水平半幅（X: -5.2 〜 +5.2、全幅 10.4 ユニット） */
export const STAGE_WIDTH_HALF = 5.2;

/** 最上階バルコニー基準高さ */
export const STAGE_TOP_Y = 14.85;

/** ステージ鉄骨ビームの厚み（天井下面判定と3Dデッキ厚みの単一基準値） */
export const STAGE_BEAM_THICKNESS = 0.28;

/** 確定版 6 層 Z レーン表示ルール定数（手前 → 奥の厳密奥行き階層・鉄骨奥行 ±0.89u 内収容） */
export const Z_LAYERS = Object.freeze({
  // Layer 6: はしご前面昇降・直下落下（現行維持）
  PLAYER_LADDER: 1.24,
  FIREBALL_LADDER: 1.28,
  BARREL_LADDER: 1.38,

  // Layer 5: 自機（通常走行・ジャンプの最優先視認層）
  PLAYER: 0.48,

  // Layer 4: 動的障害物（タル・エネルギー缶・バウンドジャッキ）
  HAZARD: 0.34,

  // Layer 3: 回収物（コイン・ハイパー電池）＆ 追跡火の玉
  PICKUP: 0.24,
  FIREBALL: 0.16,

  // Layer 2: 100m 光る杭 ＆ 巡回敵・トゲ敵
  RIVET: 0.00,
  ENEMY: -0.14,

  // Layer 1: ヒロイン・オイル炉・巨大ボス・木箱（奥側基準配置）
  HEROINE: 0.00,
  FURNACE: -0.22,
  BOSS: -0.24,
  CRATE: -0.54
});

/** カメラフレーミング目標横幅（左右支柱含む） */
export const CAMERA_DESIRED_WIDTH = 11.6;

/** カメラフレーミング目標縦幅（土台〜最上階ヒロイン頭上） */
export const CAMERA_DESIRED_HEIGHT = 17.6;

/** タワー中央基準Y座標 */
export const CAMERA_TOWER_CENTER_Y = 7.85;

/** 透視カメラ垂直視野角（度） */
export const CAMERA_FOV = 44;

/** Retina DPR 上限（3D WebGL 最大 2x 制限） */
export const MAX_DPR = 2;

/* ============================================================================
 * 3. ゲームループ・60Hz 固定タイムステップ定数
 * ========================================================================== */

export const FIXED_FPS = 60;
export const FIXED_FRAME_MS = 1000 / FIXED_FPS;
export const FIXED_DT = 1 / FIXED_FPS;

/** 復帰時・スパイク時のフレームデルタ上限（33.33ms = 2フレーム分） */
export const MAX_FRAME_DELTA_MS = FIXED_FRAME_MS * 2;

/** 1固定フレームあたりの物理サブステップ数 */
export const PHYSICS_SUBSTEPS = 2;

/* ============================================================================
 * 4. プレイヤー物理・アクション・落下ダメージ定数（A案準拠）
 * ========================================================================== */

export const PLAYER_MAX_HP = 3;
export const PLAYER_MAX_SPEED = 4.7;
export const PLAYER_POWER_SPEED = 5.6;
export const PLAYER_LADDER_SPEED = 3.9;

/** ジャンプ初速（最高点 = 6.3^2 / (2 * 18.0) ≈ 1.10 < 落下閾値 2.30 < 最小層間 2.34） */
export const PLAYER_JUMP_VY = 6.3;
export const PLAYER_LADDER_JUMP_VY = 5.8;
export const PLAYER_STOMP_VY = 7.0;

export const PLAYER_GRAVITY_NORMAL = 18.0;
export const PLAYER_GRAVITY_SHORT_HOP = 24.0;
export const PLAYER_MAX_FALL_VY = -14.0;

/** プレイヤー頭頂高さ（天井ヘッドバンプ判定用・WalkJump視覚補正と一致） */
export const PLAYER_HEAD_HEIGHT = 1.13;

/** 1ダメージ＋直前安全床復帰となる高所落下距離閾値 */
export const PLAYER_FALL_DAMAGE_THRESHOLD = 2.30;

/** 75m等の奈落落下判定Y座標 */
export const ABYSS_Y = -1.0;

/** コヨーテタイム・先行ジャンプ・パンチ・無敵・パワー時間（秒） */
export const PLAYER_COYOTE_TIME = 0.12;
export const PLAYER_JUMP_BUFFER_TIME = 0.13;
export const PLAYER_PUNCH_DURATION = 0.20;
export const PLAYER_PUNCH_COOLDOWN = 0.32;
export const PLAYER_INVULN_DURATION = 1.05;
export const POWER_UP_DURATION = 3.6;

/** ハイパー電池の残り時間切れ際予告を開始する閾値（秒） */
export const POWER_UP_WARN_SEC = 1.1;

/** A案：ハイパー電池中もジャンプ・はしご昇降を許可 */
export const POWER_UP_ALLOW_JUMP_AND_LADDER = true;

/** 空中浮遊ハイパー電池の床面からの基準高さ・縦取得半径・浮遊ボビング幅（SSOT） */
export const FLOATING_BATTERY_Y_OFFSET = 1.10;
export const FLOATING_BATTERY_PICKUP_RY = 0.60;
export const FLOATING_BATTERY_BOB_AMP = 0.08;

/* ============================================================================
 * 5. 余韻（Afterglow）・ステージ遷移・タイマー演出定数
 * ========================================================================== */

/** ゲームオーバー確定後、ダウン演出を見せてリザルトを出すまでの余韻時間（ms） */
export const AFTERGLOW_GAMEOVER_MS = 2200;

/** 通常ステージクリア後の喜びダンス〜ボス急襲・ハート割れ・2本脱出ハシゴ拉致・見送り余韻時間（ms） */
export const AFTERGLOW_CLEAR_MS = 4450;

/** 100m 杭8本抜き後のボス大墜落〜6F自動合流〜ループ別お祝い余韻時間（ms） */
export const AFTERGLOW_RIVET_COLLAPSE_MS = 5050;

/** 初回起動時オープニング演出（ボス登場・威嚇・ヒロイン助け求め・開始余韻）の長さ（秒） */
export const INTRO_CUTSCENE_SEC = 3.75;

/** 各ステージ開始直後にボス攻撃・スポーナー・タイマー減算を猶予する初手時間（秒） */
export const STAGE_READY_GRACE_SEC = 0.65;

/** 100m 杭抜き時にボルト消失から床穴開放までの遅延崩落時間（秒） */
export const RIVET_HOLE_DELAY_SEC = 0.48;

/* ============================================================================
 * 6. スコア ＆ ボーナス制限時間定数（100点刻み4階層・遅延稼ぎ封鎖対応）
 * ========================================================================== */

export const SCORE_VALUES = Object.freeze({
  // 階層1 (+100 / ハイパー時 +200)
  JUMP_WOOD_BARREL: 100,
  JUMP_IRON_BARREL: 100,
  JUMP_CAN: 100,
  JUMP_HIGH_VOLT_CAN: 100,
  JUMP_JACK: 100,
  JUMP_FIREBALL: 100,
  SMASH_WOOD_BARREL: 100,
  SMASH_CAN: 100,
  CRATE_BREAK: 100,

  // 階層2 (+200 / ハイパー時 +400)
  COIN: 200,
  KO_WALKER: 200,

  // 階層3 (+300 / ハイパー時 +600 ※BATTERY取得自体は+300固定)
  STOMP_WALKER: 300,
  KO_SPIKY: 300,
  RIVET_PULL: 300,
  BATTERY: 300,

  // 階層4 (+400 / ハイパー限定のため常に +800)
  SMASH_IRON_BARREL: 400,
  SMASH_HIGH_VOLT_CAN: 400,
  SMASH_JACK: 400,
  SMASH_FIREBALL: 400,

  // クリア・腕前ボーナス（ハイパー2倍対象外）
  DOUBLE_HIT_BONUS: 100,
  NO_DAMAGE_BONUS: 500,
  FULL_HP_BONUS: 500,
  ALL_COINS_BONUS: 600,
  STAGE_CLEAR_BASE: 1000,
  STAGE_CLEAR_LOOP_STEP: 200,
  LOOP_CLEAR_BONUS: 2000,
  LOOP_CLEAR_LOOP_STEP: 500
});

/** ボーナス制限時間（100ポイント単位で周回別間隔ごとに減少、0でタイムアウト1ダメージ＋1500再充填） */
export const BONUS_TIMER_STEP = 100;
export const BONUS_TIMER_INTERVAL_SEC = 1.7;
export const BONUS_TIMER_REFILL = 1500;

/** 無限湧きオブジェクト（タル・缶・ジャッキ・火の玉）の1ステージ得点上限個数 */
export const STAGE_SPAWNED_SCORE_CAP = 15;

/* ============================================================================
 * 7. ステージメタ情報 ＆ 周回難易度スケーリング（1〜5周目）
 * ========================================================================== */

export const STAGE_META = Object.freeze([
  Object.freeze({
    index: 0,
    code: '25m',
    name: '25m IRON GIRDERS',
    shortDesc: '6層の鉄骨と転がるタルを突破せよ！',
    baseBonus: 3000
  }),
  Object.freeze({
    index: 1,
    code: '50m',
    name: '50m CONVEYOR FACTORY',
    shortDesc: '反転コンベアと伸縮はしごを攻略せよ！',
    baseBonus: 3500
  }),
  Object.freeze({
    index: 2,
    code: '75m',
    name: '75m ELEVATOR SHAFT',
    shortDesc: '2系統リフトを乗り継ぎジャッキを回避せよ！',
    baseBonus: 3500
  }),
  Object.freeze({
    index: 3,
    code: '100m',
    name: '100m RIVET TOWER',
    shortDesc: '8本の光る杭をすべて抜きボスを落とせ！',
    baseBonus: 4000
  })
]);

/**
 * 周回別難易度テーブル（5周目で最高難易度に到達し以降は維持）
 */
export const LOOP_DIFFICULTY = Object.freeze([
  Object.freeze({
    loop: 1,
    barrelIntervalBase: 2.85,
    barrelIntervalMin: 1.95,
    barrelSpeedMul: 1.00,
    barrelLadderDropMul: 1.00,
    ironRatio: 0.22,
    fireballMax: 2,
    fireballSpeedMul: 1.00,
    fireballChaseProb: 0.50,
    conveyorSpeedMul: 1.00,
    jackInterval: 2.75,
    jackSpeedMul: 1.00,
    doubleJackChance: 0.30,
    doubleJackDelay: 0.68,
    powerDuration: 3.6,
    bonusCap: 4000,
    bonusIntervalSec: 1.70,
    bossThrowTempo: 1.00,
    enemySpeedMul: 1.00,
    canIntervalMul: 1.00,
    highVoltCanRatio: 0.18
  }),
  Object.freeze({
    loop: 2,
    barrelIntervalBase: 2.45,
    barrelIntervalMin: 1.65,
    barrelSpeedMul: 1.12,
    barrelLadderDropMul: 1.10,
    ironRatio: 0.30,
    fireballMax: 3,
    fireballSpeedMul: 1.12,
    fireballChaseProb: 0.56,
    conveyorSpeedMul: 1.15,
    jackInterval: 2.45,
    jackSpeedMul: 1.18,
    doubleJackChance: 0.38,
    doubleJackDelay: 0.65,
    powerDuration: 3.5,
    bonusCap: 4500,
    bonusIntervalSec: 1.55,
    bossThrowTempo: 1.08,
    enemySpeedMul: 1.06,
    canIntervalMul: 0.94,
    highVoltCanRatio: 0.24
  }),
  Object.freeze({
    loop: 3,
    barrelIntervalBase: 2.15,
    barrelIntervalMin: 1.45,
    barrelSpeedMul: 1.24,
    barrelLadderDropMul: 1.20,
    ironRatio: 0.36,
    fireballMax: 4,
    fireballSpeedMul: 1.24,
    fireballChaseProb: 0.62,
    conveyorSpeedMul: 1.28,
    jackInterval: 2.20,
    jackSpeedMul: 1.24,
    doubleJackChance: 0.45,
    doubleJackDelay: 0.62,
    powerDuration: 3.4,
    bonusCap: 5000,
    bonusIntervalSec: 1.42,
    bossThrowTempo: 1.16,
    enemySpeedMul: 1.12,
    canIntervalMul: 0.88,
    highVoltCanRatio: 0.29
  }),
  Object.freeze({
    loop: 4,
    barrelIntervalBase: 1.90,
    barrelIntervalMin: 1.28,
    barrelSpeedMul: 1.32,
    barrelLadderDropMul: 1.22,
    ironRatio: 0.40,
    fireballMax: 4,
    fireballSpeedMul: 1.34,
    fireballChaseProb: 0.67,
    conveyorSpeedMul: 1.38,
    jackInterval: 1.98,
    jackSpeedMul: 1.30,
    doubleJackChance: 0.52,
    doubleJackDelay: 0.59,
    powerDuration: 3.3,
    bonusCap: 5000,
    bonusIntervalSec: 1.32,
    bossThrowTempo: 1.24,
    enemySpeedMul: 1.18,
    canIntervalMul: 0.83,
    highVoltCanRatio: 0.34
  }),
  Object.freeze({
    loop: 5,
    barrelIntervalBase: 1.68,
    barrelIntervalMin: 1.12,
    barrelSpeedMul: 1.40,
    barrelLadderDropMul: 1.25,
    ironRatio: 0.44,
    fireballMax: 5,
    fireballSpeedMul: 1.45,
    fireballChaseProb: 0.72,
    conveyorSpeedMul: 1.48,
    jackInterval: 1.80,
    jackSpeedMul: 1.36,
    doubleJackChance: 0.58,
    doubleJackDelay: 0.56,
    powerDuration: 3.2,
    bonusCap: 5000,
    bonusIntervalSec: 1.22,
    bossThrowTempo: 1.32,
    enemySpeedMul: 1.24,
    canIntervalMul: 0.78,
    highVoltCanRatio: 0.38
  })
]);

/**
 * 周回数に応じた難易度設定を取得（1始まり、5周目以降は5周目設定を維持）
 * @param {number} loopNum
 * @returns {Readonly<typeof LOOP_DIFFICULTY[0]>}
 */
export function getLoopDifficulty(loopNum) {
  const safeLoop = Number.isFinite(loopNum) ? Math.max(1, Math.floor(loopNum)) : 1;
  const idx = Math.min(safeLoop - 1, LOOP_DIFFICULTY.length - 1);
  return LOOP_DIFFICULTY[idx];
}

/**
 * ステージ番号と周回数から初期ボーナスタイマー値を算出（周回ごとに+500、上限5000）
 * @param {number} stageIndex
 * @param {number} loopNum
 * @returns {number}
 */
export function getStageInitialBonus(stageIndex, loopNum) {
  const meta = STAGE_META[stageIndex] || STAGE_META[0];
  const safeLoop = Number.isFinite(loopNum) ? Math.max(1, Math.floor(loopNum)) : 1;
  const diff = getLoopDifficulty(safeLoop);
  const scaled = meta.baseBonus + (safeLoop - 1) * 500;
  return Math.min(scaled, Math.max(meta.baseBonus, diff.bonusCap));
}

/* ============================================================================
 * 8. 環境判定（isInAppWebView vs hasAgentSDK の厳格分離：第2章 2.1準拠）
 * ========================================================================== */

export const PlatformDetector = (() => {
  const hasWindow = typeof window !== 'undefined';
  const ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : '';
  const hasAgentSDK = hasWindow && typeof window.AgentSDK !== 'undefined';
  const isGravityUA = /gravity/i.test(ua);
  const isIOS = /(iPhone|iPad|iPod)/i.test(ua);
  const isIOSWebView = isIOS && !/Safari\//i.test(ua);
  const isInAppWebView = hasAgentSDK || isGravityUA || isIOSWebView;
  return Object.freeze({ hasAgentSDK, isInAppWebView, isIOS });
})();

/* ============================================================================
 * 9. SafeStorage（iOS WebView localStorage 例外防護：第3章 3.3準拠）
 * ========================================================================== */

export const SafeStorage = {
  _mem: new Map(),

  /**
   * 値を安全に取得
   * @param {string} key
   * @param {string|null} fallback
   * @returns {string|null}
   */
  get(key, fallback = null) {
    try {
      const v = window.localStorage.getItem(key);
      return v !== null ? v : fallback;
    } catch (_err) {
      return this._mem.has(key) ? this._mem.get(key) : fallback;
    }
  },

  /**
   * 値を安全に保存
   * @param {string} key
   * @param {string|number} val
   */
  set(key, val) {
    const strVal = String(val);
    this._mem.set(key, strVal);
    try {
      window.localStorage.setItem(key, strVal);
    } catch (_err) {
      // プライベートモードや容量制限時はメモリフォールバックのみで継続
    }
  }
};

/* ============================================================================
 * 10. 安全文字列・数値・丸めユーティリティ（第3章・第5章・第7章準拠）
 * ========================================================================== */

/**
 * XSS完全防止用 HTML エスケープ
 * @param {unknown} str
 * @returns {string}
 */
export function escapeHTML(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * サロゲートペア・絵文字を壊さない安全な文字列切り詰め
 * @param {unknown} str
 * @param {number} maxLen
 * @returns {string}
 */
export function truncateEmojiSafe(str, maxLen) {
  const chars = Array.from(String(str ?? ''));
  if (chars.length <= maxLen) return chars.join('');
  return chars.slice(0, Math.max(0, maxLen)).join('');
}

/**
 * スコア表示フォーマット（100,000以上は桁溢れ防止の短縮表記に対応）
 * @param {number} score
 * @param {boolean} padZero
 * @returns {string}
 */
export function formatScore(score, padZero = false) {
  const safe = Number.isFinite(score) ? Math.max(0, Math.floor(score)) : 0;
  if (safe >= 1000000) {
    return `${Math.floor(safe / 10000) / 100}M`;
  }
  if (safe >= 100000) {
    return `${Math.floor(safe / 100) / 10}k`;
  }
  if (padZero) {
    return String(safe).padStart(5, '0');
  }
  return safe.toLocaleString('en-US');
}

/**
 * NaN / Infinity を完全に遮断する有限数ガード
 * @param {number} value
 * @param {number} fallback
 * @returns {number}
 */
export function safeFinite(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

/**
 * 数値クランプ（NaN防護付き）
 * @param {number} val
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
export function clamp(val, min, max) {
  if (!Number.isFinite(val)) return min;
  return val < min ? min : (val > max ? max : val);
}

/**
 * 線形補間
 * @param {number} a
 * @param {number} b
 * @param {number} t
 * @returns {number}
 */
export function lerp(a, b, t) {
  return a + (b - a) * clamp(t, 0, 1);
}

/** 純粋算術丸め（toFixed 文字列生成によるGC防止） */
export function round1(v) {
  return Math.round(v * 10) / 10;
}

export function round2(v) {
  return Math.round(v * 100) / 100;
}