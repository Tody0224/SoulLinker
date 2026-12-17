import test from 'node:test';
import assert from 'node:assert/strict';
import { computeGbaDisplaySize, GBA_NATIVE_WIDTH, GBA_NATIVE_HEIGHT } from '../public/js/emulator/display-scale.js';

test('mantém múltiplos inteiros exatos em 1x DPR (ex: 1300x820 com espaço 726x698)', () => {
  const res = computeGbaDisplaySize(726, 698, 1);
  assert.equal(res.isIntegerPhysical, true);
  assert.equal(res.physicalScale, 3);
  assert.equal(res.cssWidth, GBA_NATIVE_WIDTH * 3);
  assert.equal(res.cssHeight, GBA_NATIVE_HEIGHT * 3);
  assert.equal(res.physicalWidth, 720);
  assert.equal(res.physicalHeight, 480);
});

test('compensa devicePixelRatio 1.25 e 1.5 para que pixels físicos sejam exatos', () => {
  const dpr125 = computeGbaDisplaySize(800, 600, 1.25);
  assert.equal(dpr125.isIntegerPhysical, true);
  assert.equal(dpr125.physicalScale, 4);
  assert.equal(dpr125.physicalWidth, 960);
  assert.equal(dpr125.physicalHeight, 640);
  assert.equal(dpr125.cssWidth, 768);
  assert.equal(dpr125.cssHeight, 512);

  const dpr15 = computeGbaDisplaySize(700, 500, 1.5);
  assert.equal(dpr15.isIntegerPhysical, true);
  assert.equal(dpr15.physicalScale, 4);
  assert.equal(dpr15.physicalWidth, 960);
  assert.equal(dpr15.physicalHeight, 640);
  assert.ok(Math.abs(dpr15.cssWidth * 1.5 - 960) < 1e-6);
  assert.ok(Math.abs(dpr15.cssHeight * 1.5 - 640) < 1e-6);
});

test('escala proporcionalmente sem estourar quando container é menor que 240x160', () => {
  const mobileTight = computeGbaDisplaySize(200, 300, 1);
  assert.equal(mobileTight.isIntegerPhysical, false);
  assert.equal(mobileTight.cssWidth, 200);
  assert.equal(mobileTight.cssHeight, 133);
});

test('não encolhe para 240x160 quando a altura fica pouco abaixo de 320px (ex: 753x305)', () => {
  const barVisible = computeGbaDisplaySize(753, 305, 1);
  assert.equal(barVisible.cssWidth, 456);
  assert.equal(barVisible.cssHeight, 304);
  assert.equal(barVisible.cssWidth * 2, barVisible.cssHeight * 3);
});
