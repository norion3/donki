/**
 * style.js
 * @version v1.14 (Jog Center Shift Right & Wider Touch Zone - Phase 1)
 * @changes
 *   - 仮想ジョグ中心を右へ移動し（標準帯: 左端から 76px → 96px）、左全倒し時の指位置を左端から 48px → 68px へ離して、押し過ぎで親指が画面端から滑り落ちる問題を緩和。全4サイズ帯で中心を右へ寄せ（SE 73→90px・Pro Max 81→102px・低高 67→87px）、下方向の押し過ぎ余裕も +4px 確保
 *   - #jog-zone 受付幅を拡張（標準 152→176px・SE 146→160px・Pro Max 162→186px・低高 134→154px）。ゾーン上端は全帯で不変のためカメラ占有帯 botOccPx への影響なし。入力中心は #jog-base 実測 rect から算出されるため input.js は無変更で、写像・速度感は不変
 *   - ジョグ配置を CSS カスタムプロパティ --jog-zone-w / --jog-center-x / --jog-center-y へ定数化し、実機感触で数px単位の微調整ができる形にした
 *
 * Tier 4 UIモジュール：外部CSSフレームワーク非依存の自己完結スタイルシート注入
 */

/* ============================================================================
 * 1. 定数
 * ========================================================================== */

/** 注入する <style> 要素の一意ID（多重注入防止） */
export const STYLE_ELEMENT_ID = 'rtdk-injected-styles';

/* ============================================================================
 * 2. 自己完結 CSS 本文（backdrop-filter 完全禁止・iOS WebKit 最適化済み）
 * ========================================================================== */

const APP_CSS = `
/* --------------------------------------------------------------------------
 * 1) iOS WebKit 完全マスク ＆ ルート固定（第7章 7.1 厳守）
 * -------------------------------------------------------------------------- */
:root {
  --safe-top: calc(env(safe-area-inset-top, 0px) + 52px);
  --safe-bottom: max(20px, env(safe-area-inset-bottom, 0px));
  --hud-height: 30px;
  --deck-height: 112px;
  /* 仮想ジョグ配置（実機感触で微調整可）: --jog-center-x は画面左端からベース中心までの距離、--jog-center-y はゾーン縦中心からのオフセット（負値で上方向） */
  --jog-zone-w: 176px;
  --jog-center-x: 96px;
  --jog-center-y: -2px;
  --accent-amber: #fbbf24;
  --accent-orange: #f97316;
  --accent-cyan: #38bdf8;
  --accent-pink: #f472b6;
  --accent-rose: #fb7185;
  --accent-emerald: #34d399;
}

*, *::before, *::after {
  box-sizing: border-box;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
  -webkit-tap-highlight-color: transparent;
}

input, textarea {
  user-select: text;
  -webkit-user-select: text;
  touch-action: manipulation;
  font-size: 16px;
}

html, body {
  margin: 0;
  padding: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  position: fixed;
  top: 0;
  left: 0;
  overscroll-behavior: none;
  -webkit-overscroll-behavior: none;
  background-color: #0f172a;
  color: #f8fafc;
  font-family: -apple-system, BlinkMacSystemFont, "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Yu Gothic", system-ui, sans-serif;
  -webkit-font-smoothing: antialiased;
}

/* --------------------------------------------------------------------------
 * 2) アプリルートコンテナ ＆ 3D キャンバス
 * -------------------------------------------------------------------------- */
#app-root {
  position: fixed;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background-color: #0f172a;
  touch-action: none;
}

#game-canvas-container {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  z-index: 1;
  touch-action: none;
}

#game-canvas {
  display: block;
  width: 100%;
  height: 100%;
  touch-action: none;
  outline: none;
}

/* --------------------------------------------------------------------------
 * 3) ハイパー電池発光フレーム ＆ フローティングスコアレイヤー
 * -------------------------------------------------------------------------- */
#power-frame {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 10;
  opacity: 0;
  transition: opacity 0.25s ease;
  box-shadow: inset 0 0 32px rgba(250, 204, 21, 0.52);
}

#power-frame.is-active {
  opacity: 1;
}

#power-frame.is-active.is-warning {
  box-shadow: inset 0 0 36px rgba(251, 146, 60, 0.72);
  animation: rtdkPowerWarn 0.34s ease-in-out infinite alternate;
}

@keyframes rtdkPowerWarn {
  0%   { opacity: 0.95; }
  100% { opacity: 0.28; }
}

#float-layer {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 35;
  overflow: hidden;
}

.float-text {
  --tx: -50%;
  position: absolute;
  pointer-events: none;
  font-weight: 900;
  font-size: 16px;
  letter-spacing: 0.02em;
  line-height: 1;
  white-space: nowrap;
  text-shadow: 0 2px 5px rgba(0, 0, 0, 0.92), 0 0 8px rgba(0, 0, 0, 0.55);
  transform-origin: center center;
  transform: translate(var(--tx), -50%);
  animation: rtdkFloatUp 1.15s cubic-bezier(0.16, 1, 0.3, 1) forwards;
  will-change: transform, opacity;
}

.float-text.align-left {
  --tx: 0%;
  transform-origin: left center;
}

.float-text.align-right {
  --tx: -100%;
  transform-origin: right center;
}

.float-text.tone-amber   { color: #fcd34d; font-size: 17px; }
.float-text.tone-sky     { color: #7dd3fc; font-size: 15px; }
.float-text.tone-yellow  { color: #fef08a; font-size: 19px; }
.float-text.tone-rose    { color: #fda4af; font-size: 18px; }
.float-text.tone-emerald { color: #6ee7b7; font-size: 18px; }
.float-text.tone-pink    { color: #f9a8d4; font-size: 20px; }
.float-text.tone-purple  { color: #d8b4fe; font-size: 14px; }

.float-text.is-clear-bonus {
  font-size: 19px;
  letter-spacing: 0.03em;
  text-shadow:
    0 2px 0 rgba(2, 6, 23, 0.96),
    0 -1.5px 0 rgba(2, 6, 23, 0.92),
    1.5px 0 0 rgba(2, 6, 23, 0.92),
    -1.5px 0 0 rgba(2, 6, 23, 0.92),
    0 3px 9px rgba(0, 0, 0, 0.94);
  animation: rtdkClearBonusHold 1.90s cubic-bezier(0.16, 1, 0.3, 1) forwards;
}

.float-text.is-quip {
  font-size: 19px;
  letter-spacing: 0.03em;
  text-shadow:
    0 2px 0 rgba(2, 6, 23, 0.96),
    0 -1.5px 0 rgba(2, 6, 23, 0.92),
    1.5px 0 0 rgba(2, 6, 23, 0.92),
    -1.5px 0 0 rgba(2, 6, 23, 0.92),
    0 3px 9px rgba(0, 0, 0, 0.94);
  animation: rtdkQuipHold 2.80s cubic-bezier(0.16, 1, 0.3, 1) forwards;
}

.float-text.is-quip.is-op-quip {
  animation: rtdkOpQuipHold 1.55s cubic-bezier(0.16, 1, 0.3, 1) forwards;
}

.float-text.is-abduct-help {
  font-size: 19px;
  letter-spacing: 0.03em;
  color: #fbcfe8;
  text-shadow:
    0 2px 0 rgba(2, 6, 23, 0.96),
    0 -1.5px 0 rgba(2, 6, 23, 0.92),
    1.5px 0 0 rgba(2, 6, 23, 0.92),
    -1.5px 0 0 rgba(2, 6, 23, 0.92),
    0 3px 9px rgba(0, 0, 0, 0.94);
  animation: rtdkAbductHelpHold 1.15s cubic-bezier(0.16, 1, 0.3, 1) forwards;
}

.float-text.is-quip.align-left,
.float-text.is-abduct-help.align-left {
  padding-left: 9px;
}

.float-text.is-quip.align-right,
.float-text.is-abduct-help.align-right {
  padding-right: 9px;
}

/* 極小発声ポインター（外側アンカー時のみキャラ方向を控えめに示す） */
.float-text.is-quip.align-left::before,
.float-text.is-quip.align-right::before,
.float-text.is-abduct-help.align-left::before,
.float-text.is-abduct-help.align-right::before {
  content: "";
  position: absolute;
  top: 50%;
  width: 0;
  height: 0;
  transform: translateY(-50%);
  filter: drop-shadow(0 1px 1px rgba(2, 6, 23, 0.95));
}

.float-text.is-quip.align-left::before,
.float-text.is-abduct-help.align-left::before {
  left: 0;
  border-top: 4px solid transparent;
  border-bottom: 4px solid transparent;
  border-right: 6px solid currentColor;
}

.float-text.is-quip.align-right::before,
.float-text.is-abduct-help.align-right::before {
  right: 0;
  border-top: 4px solid transparent;
  border-bottom: 4px solid transparent;
  border-left: 6px solid currentColor;
}

.float-text.is-goal-quip {
  font-size: 21px;
  letter-spacing: 0.03em;
  text-shadow:
    0 2px 0 rgba(2, 6, 23, 0.96),
    0 -1.5px 0 rgba(2, 6, 23, 0.92),
    1.5px 0 0 rgba(2, 6, 23, 0.92),
    -1.5px 0 0 rgba(2, 6, 23, 0.92),
    0 3px 10px rgba(0, 0, 0, 0.95);
  animation: rtdkGoalQuipHold 1.85s cubic-bezier(0.16, 1, 0.3, 1) forwards;
}

/* 100m クリア専用・控えめ 2 行ループ別お祝い（枠なし・星なし・均一文字・2.35s 穏やかホールド） */
.float-celebrate {
  --tx: -50%;
  position: absolute;
  pointer-events: none;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
  text-align: center;
  transform-origin: center center;
  transform: translate(var(--tx), -50%);
  animation: rtdkLoopCelebrateHold 2.35s cubic-bezier(0.16, 1, 0.3, 1) forwards;
  will-change: transform, opacity;
}

.float-celebrate .celebrate-sub {
  display: block;
  font-size: 11px;
  font-weight: 900;
  letter-spacing: 0.10em;
  line-height: 1;
  color: #fcd34d;
  text-shadow:
    0 1.5px 0 rgba(2, 6, 23, 0.96),
    0 -1px 0 rgba(2, 6, 23, 0.92),
    1px 0 0 rgba(2, 6, 23, 0.92),
    -1px 0 0 rgba(2, 6, 23, 0.92),
    0 2px 6px rgba(0, 0, 0, 0.90);
}

.float-celebrate .celebrate-main {
  display: block;
  font-size: 21px;
  font-weight: 900;
  letter-spacing: 0.04em;
  line-height: 1;
  color: #fef08a;
  text-shadow:
    0 2px 0 rgba(2, 6, 23, 0.96),
    0 -1.5px 0 rgba(2, 6, 23, 0.92),
    1.5px 0 0 rgba(2, 6, 23, 0.92),
    -1.5px 0 0 rgba(2, 6, 23, 0.92),
    0 3px 10px rgba(0, 0, 0, 0.94);
}

.float-celebrate.is-loop-1 .celebrate-main { color: #fef08a; }
.float-celebrate.is-loop-2 .celebrate-main { color: #bae6fd; }
.float-celebrate.is-loop-3 .celebrate-main { color: #a7f3d0; }
.float-celebrate.is-loop-4 .celebrate-main { color: #fbcfe8; }
.float-celebrate.is-loop-5 .celebrate-main { color: #fffbeb; }
.float-celebrate.is-loop-6 .celebrate-main { color: #fde68a; }

.float-text.is-panic-quip {
  font-size: 21px;
  letter-spacing: 0.04em;
  color: #fde047;
  text-shadow:
    0 2px 0 rgba(127, 29, 29, 0.96),
    0 -1.5px 0 rgba(2, 6, 23, 0.95),
    1.5px 0 0 rgba(2, 6, 23, 0.95),
    -1.5px 0 0 rgba(2, 6, 23, 0.95),
    0 3px 10px rgba(0, 0, 0, 0.95);
  animation: rtdkPanicQuipHold 1.75s cubic-bezier(0.16, 1, 0.3, 1) forwards;
}

/* 1文字可変アーケードタイポグラフィ（HELP! クレッシェンド／ボス擬音／祝福ウェーブ／空白保証） */
.quip-char {
  display: inline-block;
  line-height: 1;
  vertical-align: middle;
  font-size: var(--cf, 1em);
  transform: translateY(var(--cy, 0px)) rotate(var(--cr, 0deg));
}

.quip-space {
  display: inline-block;
  width: 0.34em;
  height: 1px;
}

.float-text.quip-help {
  color: #fbcfe8;
}

.float-text.quip-boss {
  color: #fca5a5;
  text-shadow:
    0 2.5px 0 rgba(69, 10, 10, 0.96),
    0 -1.5px 0 rgba(2, 6, 23, 0.94),
    1.5px 0 0 rgba(2, 6, 23, 0.94),
    -1.5px 0 0 rgba(2, 6, 23, 0.94),
    0 4px 10px rgba(0, 0, 0, 0.95);
}

.float-text.quip-goal .quip-char {
  animation: rtdkCharWave 0.42s ease-in-out var(--cd, 0s) infinite alternate;
}

.float-heart {
  position: absolute;
  pointer-events: none;
  width: 34px;
  height: 34px;
  transform: translate(-50%, -62%);
  filter: drop-shadow(0 2px 6px rgba(244, 114, 182, 0.72)) drop-shadow(0 0 2px rgba(2, 6, 23, 0.95));
  animation: rtdkClearHeart 1.95s cubic-bezier(0.16, 1, 0.3, 1) forwards;
  will-change: transform, opacity;
}

.float-heart.is-hold {
  animation: rtdkClearHeartHold 0.38s cubic-bezier(0.16, 1, 0.3, 1) forwards;
}

.float-heart svg {
  width: 100%;
  height: 100%;
  display: block;
}

/* 25m / 50m / 75m クリア時ボス急襲によるその場ハート割れ（左右2片落下） */
.float-broken-heart {
  position: absolute;
  pointer-events: none;
  width: 34px;
  height: 34px;
  transform: translate(-50%, -62%);
  filter: drop-shadow(0 2px 6px rgba(251, 113, 133, 0.72)) drop-shadow(0 0 2px rgba(2, 6, 23, 0.95));
  animation: rtdkBrokenHeartRoot 1.35s ease-out forwards;
  will-change: transform, opacity;
}

.float-broken-heart .heart-half-l,
.float-broken-heart .heart-half-r {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
  will-change: transform, opacity;
}

.float-broken-heart .heart-half-l {
  transform-origin: 45% 60%;
  animation: rtdkHeartSplitLeft 1.35s cubic-bezier(0.22, 0.61, 0.36, 1) forwards;
}

.float-broken-heart .heart-half-r {
  transform-origin: 55% 60%;
  animation: rtdkHeartSplitRight 1.35s cubic-bezier(0.22, 0.61, 0.36, 1) forwards;
}

@keyframes rtdkFloatUp {
  0%   { opacity: 0; transform: translate(var(--tx, -50%), -25%) scale(0.68); }
  16%  { opacity: 1; transform: translate(var(--tx, -50%), -62%) scale(1.10); }
  26%  { opacity: 1; transform: translate(var(--tx, -50%), -66%) scale(1.0); }
  68%  { opacity: 1; transform: translate(var(--tx, -50%), -98%) scale(1.0); }
  100% { opacity: 0; transform: translate(var(--tx, -50%), -152%) scale(0.96); }
}

@keyframes rtdkClearBonusHold {
  0%   { opacity: 0; transform: translate(var(--tx, -50%), -20%) scale(0.64); }
  12%  { opacity: 1; transform: translate(var(--tx, -50%), -60%) scale(1.12); }
  20%  { opacity: 1; transform: translate(var(--tx, -50%), -56%) scale(1.0); }
  80%  { opacity: 1; transform: translate(var(--tx, -50%), -68%) scale(1.0); }
  100% { opacity: 0; transform: translate(var(--tx, -50%), -94%) scale(0.95); }
}

@keyframes rtdkQuipHold {
  0%   { opacity: 0; transform: translate(var(--tx, -50%), -28%) scale(0.62); }
  8%   { opacity: 1; transform: translate(var(--tx, -50%), -62%) scale(1.12); }
  13%  { opacity: 1; transform: translate(var(--tx, -50%), -58%) scale(1.0); }
  85%  { opacity: 1; transform: translate(var(--tx, -50%), -66%) scale(1.0); }
  100% { opacity: 0; transform: translate(var(--tx, -50%), -88%) scale(0.95); }
}

@keyframes rtdkOpQuipHold {
  0%   { opacity: 0; transform: translate(var(--tx, -50%), -28%) scale(0.62); }
  12%  { opacity: 1; transform: translate(var(--tx, -50%), -62%) scale(1.12); }
  20%  { opacity: 1; transform: translate(var(--tx, -50%), -58%) scale(1.0); }
  78%  { opacity: 1; transform: translate(var(--tx, -50%), -66%) scale(1.0); }
  100% { opacity: 0; transform: translate(var(--tx, -50%), -88%) scale(0.95); }
}

@keyframes rtdkAbductHelpHold {
  0%   { opacity: 0; transform: translate(var(--tx, -50%), -24%) scale(0.62); }
  12%  { opacity: 1; transform: translate(var(--tx, -50%), -56%) scale(1.14); }
  22%  { opacity: 1; transform: translate(var(--tx, -50%), -50%) scale(1.0); }
  68%  { opacity: 1; transform: translate(var(--tx, -50%), -54%) scale(1.0); }
  100% { opacity: 0; transform: translate(var(--tx, -50%), -68%) scale(0.94); }
}

@keyframes rtdkGoalQuipHold {
  0%   { opacity: 0; transform: translate(var(--tx, -50%), -24%) scale(0.60); }
  12%  { opacity: 1; transform: translate(var(--tx, -50%), -62%) scale(1.14); }
  20%  { opacity: 1; transform: translate(var(--tx, -50%), -58%) scale(1.0); }
  80%  { opacity: 1; transform: translate(var(--tx, -50%), -64%) scale(1.0); }
  100% { opacity: 0; transform: translate(var(--tx, -50%), -84%) scale(0.95); }
}

@keyframes rtdkLoopCelebrateHold {
  0%   { opacity: 0; transform: translate(var(--tx, -50%), -36%) scale(0.88); }
  10%  { opacity: 1; transform: translate(var(--tx, -50%), -52%) scale(1.04); }
  18%  { opacity: 1; transform: translate(var(--tx, -50%), -50%) scale(1.0); }
  84%  { opacity: 1; transform: translate(var(--tx, -50%), -52%) scale(1.0); }
  100% { opacity: 0; transform: translate(var(--tx, -50%), -60%) scale(0.97); }
}

@keyframes rtdkPanicQuipHold {
  0%   { opacity: 0; transform: translate(var(--tx, -50%), -32%) scale(0.64); }
  8%   { opacity: 1; transform: translate(calc(var(--tx, -50%) - 4px), -62%) scale(1.16); }
  14%  { opacity: 1; transform: translate(calc(var(--tx, -50%) + 4px), -58%) scale(1.06); }
  20%  { opacity: 1; transform: translate(calc(var(--tx, -50%) - 3px), -60%) scale(1.02); }
  26%  { opacity: 1; transform: translate(calc(var(--tx, -50%) + 2px), -60%) scale(1.0); }
  82%  { opacity: 1; transform: translate(var(--tx, -50%), -64%) scale(1.0); }
  100% { opacity: 0; transform: translate(var(--tx, -50%), -84%) scale(0.94); }
}

@keyframes rtdkCharWave {
  0%   { transform: translateY(var(--cy, 0px)) rotate(var(--cr, 0deg)); }
  100% { transform: translateY(calc(var(--cy, 0px) - 3px)) rotate(var(--cr, 0deg)); }
}

@keyframes rtdkClearHeart {
  0%   { opacity: 0; transform: translate(-50%, -20%) scale(0.35); }
  14%  { opacity: 1; transform: translate(-50%, -62%) scale(1.22); }
  24%  { opacity: 1; transform: translate(-50%, -58%) scale(1.0); }
  48%  { opacity: 1; transform: translate(-50%, -74%) scale(1.08); }
  72%  { opacity: 1; transform: translate(-50%, -68%) scale(1.0); }
  84%  { opacity: 1; transform: translate(-50%, -82%) scale(1.04); }
  100% { opacity: 0; transform: translate(-50%, -106%) scale(0.90); }
}

@keyframes rtdkClearHeartHold {
  0%   { opacity: 0; transform: translate(-50%, -20%) scale(0.35); }
  58%  { opacity: 1; transform: translate(-50%, -62%) scale(1.20); }
  100% { opacity: 1; transform: translate(-50%, -62%) scale(1.0); }
}

@keyframes rtdkBrokenHeartRoot {
  0%   { opacity: 1; transform: translate(-50%, -62%) scale(1.0); }
  10%  { opacity: 1; transform: translate(-50%, -62%) scale(1.10); }
  76%  { opacity: 1; transform: translate(-50%, -62%) scale(1.0); }
  100% { opacity: 0; transform: translate(-50%, -62%) scale(0.95); }
}

@keyframes rtdkHeartSplitLeft {
  0%   { opacity: 1; transform: translate(0px, 0px) rotate(0deg); }
  14%  { opacity: 1; transform: translate(-4px, -3px) rotate(-10deg); }
  36%  { opacity: 1; transform: translate(-11px, 4px) rotate(-22deg); }
  78%  { opacity: 0.92; transform: translate(-18px, 34px) rotate(-42deg); }
  100% { opacity: 0; transform: translate(-22px, 52px) rotate(-54deg); }
}

@keyframes rtdkHeartSplitRight {
  0%   { opacity: 1; transform: translate(0px, 0px) rotate(0deg); }
  14%  { opacity: 1; transform: translate(4px, -3px) rotate(10deg); }
  36%  { opacity: 1; transform: translate(11px, 4px) rotate(22deg); }
  78%  { opacity: 0.92; transform: translate(18px, 34px) rotate(42deg); }
  100% { opacity: 0; transform: translate(22px, 52px) rotate(54deg); }
}

/* --------------------------------------------------------------------------
 * 4) 上段 HUD（高さ 30px・スコア等表示専用・操作ボタンなし：設計書v2.1）
 * -------------------------------------------------------------------------- */
#game-header {
  position: absolute;
  top: var(--safe-top);
  left: 0;
  right: 0;
  z-index: 50;
  padding: 0 10px;
  pointer-events: none;
  display: flex;
  flex-direction: column;
  align-items: center;
}

.hud-bar {
  width: 100%;
  max-width: 440px;
  height: var(--hud-height);
  padding: 0 10px;
  border-radius: 15px;
  background-color: rgba(15, 23, 42, 0.78);
  border: 1px solid rgba(255, 255, 255, 0.14);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.35);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.hud-left {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  flex-shrink: 0;
}

#hud-stage {
  font-size: 11px;
  font-weight: 900;
  letter-spacing: 0.04em;
  color: #fbbf24;
  background-color: rgba(251, 191, 36, 0.14);
  border: 1px solid rgba(251, 191, 36, 0.28);
  padding: 2px 6px;
  border-radius: 8px;
  line-height: 1.1;
  white-space: nowrap;
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
  font-feature-settings: "tnum";
}

#hud-stage.is-stage-pulse {
  animation: rtdkHudStagePulse 0.55s cubic-bezier(0.22, 1, 0.36, 1) forwards;
}

@keyframes rtdkHudStagePulse {
  0% {
    transform: scale(1);
    color: #fbbf24;
    background-color: rgba(251, 191, 36, 0.14);
    border-color: rgba(251, 191, 36, 0.28);
    box-shadow: 0 0 0 rgba(251, 191, 36, 0);
  }
  32% {
    transform: scale(1.14);
    color: #fef08a;
    background-color: rgba(251, 191, 36, 0.36);
    border-color: rgba(253, 224, 71, 0.85);
    box-shadow: 0 0 12px rgba(251, 191, 36, 0.55);
  }
  100% {
    transform: scale(1);
    color: #fbbf24;
    background-color: rgba(251, 191, 36, 0.14);
    border-color: rgba(251, 191, 36, 0.28);
    box-shadow: 0 0 0 rgba(251, 191, 36, 0);
  }
}

#hud-hearts {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}

.hud-heart-svg {
  width: 14px;
  height: 14px;
  display: block;
  transition: transform 0.18s ease, opacity 0.18s ease;
}

.hud-heart-svg.is-lost {
  opacity: 0.25;
  transform: scale(0.86);
}

#hud-score-wrap {
  display: flex;
  align-items: baseline;
  justify-content: center;
  gap: 4px;
  min-width: 0;
  flex: 1;
}

.hud-score-label {
  font-size: 9px;
  font-weight: 800;
  letter-spacing: 0.08em;
  color: #94a3b8;
  flex-shrink: 0;
}

#hud-score {
  font-size: 15px;
  font-weight: 900;
  color: #ffffff;
  letter-spacing: 0.03em;
  font-variant-numeric: tabular-nums;
  font-feature-settings: "tnum";
  white-space: nowrap;
}

#hud-bonus-wrap {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.hud-timer-svg {
  width: 13px;
  height: 13px;
  display: block;
  color: #38bdf8;
  flex-shrink: 0;
}

#hud-bonus {
  font-size: 12px;
  font-weight: 900;
  color: #7dd3fc;
  min-width: 34px;
  text-align: right;
  font-variant-numeric: tabular-nums;
  font-feature-settings: "tnum";
  white-space: nowrap;
}

#hud-bonus.is-low {
  color: #fb7185;
}

/* ハイパー電池 3px 極細ゲージ（HUDバー直下） */
#power-bar-wrap {
  width: calc(100% - 24px);
  max-width: 416px;
  height: 3px;
  margin-top: 3px;
  border-radius: 9999px;
  background-color: rgba(15, 23, 42, 0.85);
  overflow: hidden;
  opacity: 0;
  transition: opacity 0.16s ease;
}

#power-bar-wrap.is-visible {
  opacity: 1;
}

#power-bar {
  width: 100%;
  height: 100%;
  border-radius: 9999px;
  background: linear-gradient(90deg, #fef08a 0%, #fbbf24 55%, #f97316 100%);
  transform-origin: left center;
}

/* --------------------------------------------------------------------------
 * 5) ステージ遷移バナー（短時間通知・非遮蔽）
 * -------------------------------------------------------------------------- */
#stage-banner {
  position: absolute;
  top: calc(var(--safe-top) + var(--hud-height) + 14px);
  left: 50%;
  transform: translateX(-50%) translateY(-8px);
  z-index: 40;
  pointer-events: none;
  padding: 6px 14px;
  border-radius: 9999px;
  background-color: rgba(15, 23, 42, 0.86);
  border: 1px solid rgba(251, 191, 36, 0.45);
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.45);
  text-align: center;
  opacity: 0;
  transition: opacity 0.24s ease, transform 0.24s ease;
  white-space: nowrap;
}

#stage-banner.is-visible {
  opacity: 1;
  transform: translateX(-50%) translateY(0);
}

#stage-banner-code {
  display: block;
  font-size: 13px;
  font-weight: 900;
  letter-spacing: 0.08em;
  color: #fde047;
  line-height: 1.15;
}

#stage-banner-sub {
  display: block;
  font-size: 10px;
  font-weight: 700;
  color: #cbd5e1;
  margin-top: 2px;
}

/* --------------------------------------------------------------------------
 * 6) 下段操作デッキ（親指エルゴノミクス最適化 ＆ 非重複 Hit Slop）
 * -------------------------------------------------------------------------- */
#controls-deck {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 25;
  height: calc(var(--deck-height) + var(--safe-bottom));
  padding-bottom: var(--safe-bottom);
  background: linear-gradient(to top, rgba(2, 6, 23, 0.88) 0%, rgba(15, 23, 42, 0.46) 68%, rgba(15, 23, 42, 0) 100%);
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  pointer-events: none;
}

/* 左手エリア：上端位置 0.0px 完全固定・中心を右へ寄せて左端押し過ぎの滑り落ちを緩和・受付幅拡張 */
#jog-zone {
  position: relative;
  width: var(--jog-zone-w);
  height: calc(var(--deck-height) + 28px);
  margin-left: 0;
  margin-bottom: -10px;
  flex-shrink: 0;
  pointer-events: auto;
  touch-action: none;
}

#jog-base {
  position: absolute;
  left: var(--jog-center-x);
  top: calc(50% + var(--jog-center-y));
  width: 106px;
  height: 106px;
  border-radius: 9999px;
  transform: translate(-50%, -50%);
  background: radial-gradient(circle at 35% 35%, rgba(255, 255, 255, 0.12), rgba(15, 23, 42, 0.48));
  border: 1.5px solid rgba(255, 255, 255, 0.24);
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.38), inset 0 0 14px rgba(56, 189, 248, 0.12);
  pointer-events: none;
  will-change: transform;
}

/* 再タッチ時の中心目安となる極小半透明中心ドット（4px） */
#jog-base::before {
  content: "";
  position: absolute;
  left: 50%;
  top: 50%;
  width: 4px;
  height: 4px;
  border-radius: 9999px;
  transform: translate(-50%, -50%);
  background-color: rgba(255, 255, 255, 0.24);
  pointer-events: none;
}

#jog-knob {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 46px;
  height: 46px;
  border-radius: 9999px;
  transform: translate(-50%, -50%);
  background: radial-gradient(circle at 32% 30%, rgba(248, 250, 252, 0.92), rgba(148, 163, 184, 0.86) 68%, rgba(71, 85, 105, 0.92));
  border: 1.5px solid rgba(255, 255, 255, 0.78);
  box-shadow: 0 4px 10px rgba(0, 0, 0, 0.55);
  pointer-events: none;
}

/* 外周4方向の極小ドット（4px・傾け方向のみ淡く発光） */
.jog-dot {
  position: absolute;
  width: 4px;
  height: 4px;
  border-radius: 9999px;
  background-color: rgba(255, 255, 255, 0.28);
  pointer-events: none;
  transition: background-color 0.08s ease, transform 0.08s ease;
}

.jog-dot-up    { top: 7px;    left: 50%; transform: translateX(-50%); }
.jog-dot-down  { bottom: 7px; left: 50%; transform: translateX(-50%); }
.jog-dot-left  { left: 7px;   top: 50%;  transform: translateY(-50%); }
.jog-dot-right { right: 7px;  top: 50%;  transform: translateY(-50%); }

.jog-dot.is-lit {
  background-color: #7dd3fc;
  box-shadow: 0 0 6px rgba(56, 189, 248, 0.9);
}

/* 右手エリア：文字なしカスタムSVGパンチ(62px) ＆ ジャンプ(70px)・約15°の自然な親指弧 */
#right-controls {
  position: relative;
  width: 160px;
  height: var(--deck-height);
  flex-shrink: 0;
  pointer-events: none;
  touch-action: none;
}

.action-btn {
  position: absolute;
  border-radius: 9999px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  cursor: pointer;
  pointer-events: auto;
  touch-action: none;
  transition: transform 0.06s ease, box-shadow 0.06s ease, filter 0.08s ease;
  box-shadow: 0 5px 0 rgba(0, 0, 0, 0.42), 0 8px 16px rgba(0, 0, 0, 0.34), inset 0 1.5px 2px rgba(255, 255, 255, 0.42);
}

/* 非重複・完全絶縁の透明 Hit Slop（ジャンプ⇔パンチ隙間 9.7px に対し合計 8px で完全分離） */
.action-btn::after {
  content: "";
  position: absolute;
  inset: -4px;
  border-radius: 9999px;
}

.action-btn.pressed {
  transform: translateY(3px) scale(0.93);
  box-shadow: 0 2px 0 rgba(0, 0, 0, 0.42), 0 4px 8px rgba(0, 0, 0, 0.32), inset 0 2px 4px rgba(0, 0, 0, 0.25);
  filter: brightness(1.16);
}

#btn-punch {
  right: 97px;
  bottom: 35px;
  width: 62px;
  height: 62px;
  background: radial-gradient(circle at 30% 28%, rgba(251, 191, 36, 0.92), rgba(234, 88, 12, 0.88) 72%, rgba(185, 28, 28, 0.90));
  border: 2px solid rgba(254, 243, 199, 0.78);
  color: #ffffff;
}

#btn-jump {
  right: 20px;
  bottom: 11px;
  width: 70px;
  height: 70px;
  background: radial-gradient(circle at 30% 28%, rgba(56, 189, 248, 0.92), rgba(37, 99, 235, 0.88) 72%, rgba(67, 56, 202, 0.90));
  border: 2px solid rgba(224, 242, 254, 0.82);
  color: #ffffff;
}

.action-btn-svg {
  pointer-events: none;
  display: block;
}

#btn-punch .action-btn-svg {
  width: 28px;
  height: 28px;
}

#btn-jump .action-btn-svg {
  width: 32px;
  height: 32px;
}

/* --------------------------------------------------------------------------
 * 7) 下段中央最下端ユーティリティドック（音量・自前SVG・z-index:60）
 * -------------------------------------------------------------------------- */
#utility-dock {
  position: absolute;
  left: 50%;
  bottom: calc(var(--safe-bottom) + 6px);
  transform: translateX(-50%);
  z-index: 60;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  pointer-events: auto;
  touch-action: none;
}

.util-btn {
  position: relative;
  width: 34px;
  height: 34px;
  border-radius: 9999px;
  background-color: rgba(15, 23, 42, 0.78);
  border: 1.5px solid rgba(148, 163, 184, 0.34);
  color: #94a3b8;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  touch-action: none;
  box-shadow: 0 3px 10px rgba(0, 0, 0, 0.40);
  transition: transform 0.08s ease, border-color 0.14s ease, color 0.14s ease, background-color 0.14s ease;
}

/* 40px 相当の透明 Hit Slop（390px 端末でも左右操作域と完全絶縁・パンチ重複ゼロ） */
.util-btn::after {
  content: "";
  position: absolute;
  inset: -3px;
  border-radius: 9999px;
}

.util-btn.pressed {
  transform: scale(0.90);
  background-color: rgba(30, 41, 59, 0.92);
}

#btn-sound.is-on {
  color: #38bdf8;
  border-color: rgba(56, 189, 248, 0.65);
  background-color: rgba(12, 34, 58, 0.86);
  box-shadow: 0 0 12px rgba(56, 189, 248, 0.28), 0 3px 10px rgba(0, 0, 0, 0.40);
}

#btn-sound.is-hint-pulse {
  animation: rtdkSoundHintPulse 1.35s ease-in-out 3;
}

@keyframes rtdkSoundHintPulse {
  0%, 100% {
    border-color: rgba(148, 163, 184, 0.34);
    color: #94a3b8;
    box-shadow: 0 3px 10px rgba(0, 0, 0, 0.40);
  }
  50% {
    border-color: rgba(56, 189, 248, 0.82);
    color: #7dd3fc;
    box-shadow: 0 0 14px rgba(56, 189, 248, 0.52), 0 3px 10px rgba(0, 0, 0, 0.40);
  }
}

.util-btn-svg {
  width: 17px;
  height: 17px;
  display: block;
  pointer-events: none;
}

/* --------------------------------------------------------------------------
 * 8) シンプル得点リザルト オーバーレイモーダル（第7章 7.3 準拠）
 *    ※ backdrop-filter 完全禁止・オプティカルセンター動的 padding-top 対応
 * -------------------------------------------------------------------------- */
#overlay-modal {
  position: absolute;
  inset: 0;
  z-index: 45;
  background-color: rgba(8, 13, 26, 0.72);
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: calc(var(--safe-top) + 52px) 18px calc(var(--safe-bottom) + 54px);
  opacity: 1;
  transition: opacity 0.24s ease;
  touch-action: none;
  overscroll-behavior: none;
}

#overlay-modal.is-hidden {
  opacity: 0;
  pointer-events: none;
}

.modal-card {
  width: 100%;
  max-width: 292px;
  background: linear-gradient(180deg, rgba(30, 41, 59, 0.96) 0%, rgba(15, 23, 42, 0.98) 100%);
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: 22px;
  padding: 18px 18px 16px;
  box-shadow: 0 18px 44px rgba(0, 0, 0, 0.62);
  text-align: center;
  position: relative;
  overflow: hidden;
  touch-action: none;
}

.modal-badge {
  display: inline-block;
  padding: 3px 12px;
  border-radius: 9999px;
  background-color: rgba(251, 191, 36, 0.16);
  border: 1px solid rgba(251, 191, 36, 0.42);
  color: #fcd34d;
  font-size: 11px;
  font-weight: 900;
  letter-spacing: 0.12em;
  margin-bottom: 12px;
}

/* 得点専用シンプル表示ブロック */
.modal-score-box {
  background-color: rgba(2, 6, 23, 0.62);
  border: 1px solid rgba(255, 255, 255, 0.10);
  border-radius: 16px;
  padding: 12px 14px 14px;
  margin-bottom: 14px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
}

.modal-score-label {
  font-size: 10px;
  font-weight: 800;
  letter-spacing: 0.12em;
  color: #94a3b8;
  line-height: 1.1;
}

#modal-score-val {
  font-size: 36px;
  font-weight: 900;
  color: #fbbf24;
  line-height: 1.08;
  letter-spacing: 0.02em;
  font-variant-numeric: tabular-nums;
  font-feature-settings: "tnum";
}

.modal-stage-sub {
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.10em;
  color: #cbd5e1;
  margin-top: 2px;
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
  font-feature-settings: "tnum";
}

/* リトライ CTA ボタン（<div role="button">） */
#btn-start {
  width: 100%;
  padding: 13px 18px;
  border-radius: 16px;
  background: linear-gradient(90deg, #fbbf24 0%, #f97316 52%, #f43f5e 100%);
  border: 1.5px solid rgba(255, 255, 255, 0.32);
  box-shadow: 0 8px 20px rgba(249, 115, 22, 0.34);
  color: #ffffff;
  font-size: 15px;
  font-weight: 900;
  letter-spacing: 0.05em;
  text-align: center;
  cursor: pointer;
  touch-action: none;
  transition: transform 0.08s ease, filter 0.10s ease;
}

#btn-start.pressed {
  transform: scale(0.96);
  filter: brightness(1.1);
}

#btn-start.is-hidden {
  display: none;
}

/* --------------------------------------------------------------------------
 * 9) デバッグ用 ステージ＆レベル選択 UI（ENABLE_DEBUG_TOOLS=true 時のみDOM生成）
 *    ※ backdrop-filter 完全不使用・SE〜Pro Max 完全非干渉
 * -------------------------------------------------------------------------- */
#btn-debug {
  position: absolute;
  left: 50%;
  bottom: calc(var(--safe-bottom) + 46px);
  transform: translateX(-50%);
  z-index: 60;
  width: 52px;
  height: 26px;
  border-radius: 13px;
  background-color: rgba(15, 23, 42, 0.84);
  border: 1px solid rgba(251, 191, 36, 0.48);
  color: #fcd34d;
  font-size: 10px;
  font-weight: 900;
  letter-spacing: 0.06em;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  cursor: pointer;
  pointer-events: auto;
  touch-action: none;
  box-shadow: 0 3px 10px rgba(0, 0, 0, 0.42);
  transition: transform 0.08s ease, background-color 0.14s ease, border-color 0.14s ease;
}

/* 下段ユーティリティおよび左シフト後パンチボタンと全画面幅で絶縁しつつ上側の押しやすさを確保 */
#btn-debug::after {
  content: "";
  position: absolute;
  top: -4px;
  right: -1px;
  bottom: 0;
  left: -1px;
  border-radius: 16px;
}

#btn-debug.pressed {
  transform: translateX(-50%) scale(0.92);
  background-color: rgba(30, 41, 59, 0.96);
}

#btn-debug.is-active {
  background-color: rgba(120, 53, 15, 0.90);
  border-color: rgba(253, 224, 71, 0.85);
  color: #fef08a;
}

.debug-gear-svg {
  width: 12px;
  height: 12px;
  display: block;
  pointer-events: none;
  flex-shrink: 0;
}

#debug-panel {
  position: absolute;
  inset: 0;
  z-index: 70;
  background-color: rgba(2, 6, 23, 0.72);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: calc(var(--safe-top) + 16px) 16px calc(var(--safe-bottom) + 16px);
  touch-action: none;
  overscroll-behavior: none;
}

#debug-panel.is-hidden {
  display: none;
}

.debug-card {
  width: 100%;
  max-width: 320px;
  background-color: rgba(15, 23, 42, 0.94);
  border: 1px solid rgba(251, 191, 36, 0.42);
  border-radius: 20px;
  padding: 14px 14px 16px;
  box-shadow: 0 18px 40px rgba(0, 0, 0, 0.68);
  touch-action: none;
}

.debug-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 12px;
  padding-bottom: 8px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.10);
}

.debug-title-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
  color: #fcd34d;
  font-size: 12px;
  font-weight: 900;
  letter-spacing: 0.06em;
}

.debug-title-wrap .debug-gear-svg {
  width: 15px;
  height: 15px;
}

#btn-debug-close {
  position: relative;
  width: 28px;
  height: 28px;
  border-radius: 9999px;
  background-color: rgba(30, 41, 59, 0.90);
  border: 1px solid rgba(148, 163, 184, 0.34);
  color: #cbd5e1;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  touch-action: none;
}

#btn-debug-close::after {
  content: "";
  position: absolute;
  inset: -6px;
  border-radius: 9999px;
}

#btn-debug-close.pressed {
  transform: scale(0.90);
  background-color: rgba(51, 65, 85, 0.95);
}

.debug-close-svg {
  width: 14px;
  height: 14px;
  display: block;
  pointer-events: none;
}

.debug-section {
  margin-bottom: 12px;
}

.debug-section-label {
  font-size: 10px;
  font-weight: 900;
  letter-spacing: 0.08em;
  color: #94a3b8;
  margin-bottom: 6px;
  text-align: left;
}

.debug-stage-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 7px;
}

.debug-level-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 6px;
}

.debug-opt-btn {
  padding: 8px 6px;
  border-radius: 12px;
  background-color: rgba(30, 41, 59, 0.84);
  border: 1.5px solid rgba(148, 163, 184, 0.26);
  color: #e2e8f0;
  text-align: center;
  cursor: pointer;
  touch-action: none;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  transition: transform 0.07s ease, border-color 0.12s ease, background-color 0.12s ease;
}

.debug-opt-btn.pressed {
  transform: scale(0.94);
}

.debug-opt-btn.is-selected {
  background-color: rgba(217, 119, 6, 0.34);
  border-color: #fbbf24;
  color: #fef08a;
  box-shadow: 0 0 12px rgba(251, 191, 36, 0.28);
}

.debug-opt-code {
  font-size: 13px;
  font-weight: 900;
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
  font-feature-settings: "tnum";
}

.debug-opt-sub {
  font-size: 9px;
  font-weight: 700;
  color: #94a3b8;
  line-height: 1.1;
}

.debug-opt-btn.is-selected .debug-opt-sub {
  color: #fde68a;
}

#btn-debug-apply {
  width: 100%;
  padding: 11px 14px;
  border-radius: 14px;
  background: linear-gradient(90deg, #fbbf24 0%, #f97316 100%);
  border: 1.5px solid rgba(255, 255, 255, 0.32);
  box-shadow: 0 6px 16px rgba(249, 115, 22, 0.34);
  color: #ffffff;
  font-size: 14px;
  font-weight: 900;
  letter-spacing: 0.04em;
  text-align: center;
  cursor: pointer;
  touch-action: none;
  transition: transform 0.08s ease, filter 0.10s ease;
}

#btn-debug-apply.pressed {
  transform: scale(0.96);
  filter: brightness(1.1);
}

/* --------------------------------------------------------------------------
 * 10) 端末サイズ別レスポンシブ最適化（iPhone SE 375px / Pro Max 430px / 低高画面）
 * -------------------------------------------------------------------------- */
@media (max-width: 380px) {
  :root {
    --deck-height: 98px;
    --jog-zone-w: 160px;
    --jog-center-x: 90px;
    --jog-center-y: -1px;
  }

  .float-celebrate .celebrate-main {
    font-size: 19px;
  }

  #jog-zone {
    height: calc(var(--deck-height) + 24px);
    margin-left: 0;
    margin-bottom: -6px;
  }

  #jog-base {
    width: 98px;
    height: 98px;
  }

  #jog-knob {
    width: 42px;
    height: 42px;
  }

  #right-controls {
    width: 150px;
  }

  #btn-punch {
    right: 92px;
    bottom: 32px;
    width: 58px;
    height: 58px;
  }

  #btn-jump {
    right: 18px;
    bottom: 10px;
    width: 66px;
    height: 66px;
  }
}

@media (min-width: 420px) {
  :root {
    --jog-zone-w: 186px;
    --jog-center-x: 102px;
    --jog-center-y: -2px;
  }

  #jog-zone {
    height: calc(var(--deck-height) + 28px);
    margin-left: 0;
    margin-bottom: -10px;
  }

  #jog-base {
    width: 112px;
    height: 112px;
  }

  #jog-knob {
    width: 48px;
    height: 48px;
  }

  #right-controls {
    width: 172px;
  }

  #btn-punch {
    right: 106px;
    bottom: 36px;
    width: 64px;
    height: 64px;
  }

  #btn-jump {
    right: 24px;
    bottom: 12px;
    width: 72px;
    height: 72px;
  }
}

@media (max-height: 560px) {
  :root {
    --deck-height: 88px;
    --jog-zone-w: 154px;
    --jog-center-x: 87px;
    --jog-center-y: -2px;
  }

  #jog-zone {
    height: calc(var(--deck-height) + 18px);
    margin-left: 0;
    margin-bottom: -4px;
  }

  #jog-base {
    width: 86px;
    height: 86px;
  }

  #jog-knob {
    width: 38px;
    height: 38px;
  }

  #right-controls {
    width: 138px;
  }

  #btn-punch {
    right: 80px;
    bottom: 26px;
    width: 48px;
    height: 48px;
  }

  #btn-jump {
    right: 14px;
    bottom: 6px;
    width: 58px;
    height: 58px;
  }

  #btn-punch .action-btn-svg {
    width: 22px;
    height: 22px;
  }

  #btn-jump .action-btn-svg {
    width: 26px;
    height: 26px;
  }

  .modal-card {
    padding: 14px 14px 12px;
  }

  #modal-score-val {
    font-size: 30px;
  }
}
`;

/* ============================================================================
 * 3. スタイル同期注入 API（main.js 冒頭で mountDOM() より前に必ず実行）
 * ========================================================================== */

/**
 * アプリケーション用自己完結スタイルシートを <head> へ同期注入する
 * 既に注入済みの場合は安全にスキップする
 * @returns {boolean} 新規注入した場合 true
 */
export function injectStyles() {
  if (typeof document === 'undefined' || !document.head) return false;
  if (document.getElementById(STYLE_ELEMENT_ID)) return false;

  const styleEl = document.createElement('style');
  styleEl.id = STYLE_ELEMENT_ID;
  styleEl.textContent = APP_CSS;
  document.head.appendChild(styleEl);
  return true;
}