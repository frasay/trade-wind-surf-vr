import assert from 'node:assert/strict';
import { GameSettings } from '../src/gameSettings.js';
import { WaveField } from '../src/waveField.js';
import { SupBoard } from '../src/supBoard.js';

function testRightHanderBayPeelAndReefDepth() {
  const settings = new GameSettings();
  assert.equal(settings.breakDirection, 1.0, 'Expected Right-Hander default (breakDirection = 1.0)');
  const wf = new WaveField(settings);
  assert.equal(wf.zFadeOut, 242.0, 'Expected ultra-long 242m bay ride (zFadeOut = 242.0)');

  const pts0 = wf.getActivePeelPoints(14.0);
  const pts1 = wf.getActivePeelPoints(16.0);
  assert.ok(pts0.length > 0 && pts1.length > 0, 'Expected active bay peel points');

  const dx = pts1[0].x - pts0[0].x;
  const dz = pts1[0].z - pts0[0].z;
  assert.ok(dz > 10.0, `Expected smooth bay swell advance (got dz=${dz.toFixed(2)})`);
  assert.ok(dx < -10.0, `Expected Right-Hander peel moving toward -X (got dx=${dx.toFixed(2)})`);

  // Verify golden-sand / reef bay shelf (shallow inner bay < 2.5m vs deep outer bay > 10m)
  const bayDepth = wf.sampleReefDepth(20.0, 18.0);
  const outerDepth = wf.sampleReefDepth(-48.0, -30.0);
  assert.ok(bayDepth < 2.5, `Expected shallow inner bay < 2.5m (got ${bayDepth.toFixed(2)}m)`);
  assert.ok(outerDepth > 10.0, `Expected deep outer bay > 10m (got ${outerDepth.toFixed(2)}m)`);
  console.log(`PASS 1: Right-hander bay peel & depth (dx=${dx.toFixed(2)}m, dz=${dz.toFixed(2)}m, inner=${bayDepth.toFixed(2)}m vs outer=${outerDepth.toFixed(2)}m)`);
}

function testCleanCorduroyFace() {
  const settings = new GameSettings();
  const wf = new WaveField(settings);
  const pts = wf.getActivePeelPoints(15.0);
  assert.ok(pts.length > 0);
  const p = pts[0];
  // For Right-Hander (breakDirection = +1), open shoulder is toward -X ahead of peel point
  const sample = wf.evaluateRaw(p.x - 10.0, p.z + 4.0, 15.0);
  assert.ok(sample.foam < 0.14, `Expected clean corduroy face foam < 0.14 (got ${sample.foam.toFixed(3)})`);
  assert.ok(sample.faceEnergy > 0.35, `Expected strong bay face energy > 0.35 (got ${sample.faceEnergy.toFixed(3)})`);
  console.log(`PASS 2: Clean corduroy face (foam=${sample.foam.toFixed(3)}, energy=${sample.faceEnergy.toFixed(2)})`);
}

function testMiniMalAutoDropInAndLongRide() {
  const settings = new GameSettings();
  const wf = new WaveField(settings);
  const board = new SupBoard(wf, null, settings);

  let maxSpeed = 0;
  const startPos = board.position.clone();
  for (let i = 0; i < 650; i++) {
    wf.step(1 / 60);
    board.step(1 / 60);
    maxSpeed = Math.max(maxSpeed, board.velocity.length());
  }
  const travel = board.position.distanceTo(startPos);
  assert.ok(maxSpeed > 8.5, `Expected effortless Mini Mal glide speed > 8.5 m/s (got ${maxSpeed.toFixed(2)})`);
  assert.ok(travel > 25.0, `Expected long bay glide travel > 25m (got ${travel.toFixed(2)}m)`);
  console.log(`PASS 3: Mini Mal auto drop-in & long ride (maxSpeed=${maxSpeed.toFixed(2)} m/s, travel=${travel.toFixed(2)}m)`);
}

function testMiniMalFlowPumpBoost() {
  function runCase(pumpWave) {
    const settings = new GameSettings();
    const wf = new WaveField(settings);
    const board = new SupBoard(wf, null, settings);
    let maxPump = 0;
    let peakSpeed = 0;
    for (let i = 0; i < 520; i++) {
      wf.step(1 / 60);
      if (pumpWave && !board.isWaitingOutBack) {
        board.armCarveInput = Math.sin(i * 0.15) * 0.65;
      } else {
        board.armCarveInput = 0.0;
      }
      board.step(1 / 60);
      maxPump = Math.max(maxPump, board.pumpBoost);
      peakSpeed = Math.max(peakSpeed, board.velocity.length());
    }
    return { maxPump, peakSpeed };
  }

  const straight = runCase(false);
  const pumped = runCase(true);
  assert.ok(pumped.maxPump > 0.35, `Expected Mini Mal rail-to-rail flow to build pumpBoost > 0.35 (got ${pumped.maxPump.toFixed(2)})`);
  assert.ok(pumped.peakSpeed > straight.peakSpeed + 0.35, `Expected pumped speed (${pumped.peakSpeed.toFixed(2)}) > straight (${straight.peakSpeed.toFixed(2)})`);
  console.log(`PASS 4: Mini Mal flow pump boost (pump=${pumped.maxPump.toFixed(2)}, straight=${straight.peakSpeed.toFixed(2)} m/s -> pumped=${pumped.peakSpeed.toFixed(2)} m/s)`);
}

function testTriggerStallAndTrim() {
  function runWithTriggers(stall, trim) {
    const settings = new GameSettings();
    const wf = new WaveField(settings);
    const board = new SupBoard(wf, null, settings);
    let activeFrames = 0;
    let sumSpeed = 0;
    let samples = 0;
    for (let i = 0; i < 480; i++) {
      wf.step(1 / 60);
      if (!board.isWaitingOutBack) {
        activeFrames++;
        board.stallInput = stall;
        board.trimInput = trim;
      }
      board.step(1 / 60);
      if (activeFrames >= 30 && activeFrames <= 150) {
        sumSpeed += board.velocity.length();
        samples++;
      }
    }
    return samples > 0 ? sumSpeed / samples : 0;
  }

  const vStall = runWithTriggers(0.95, 0.0);
  const vNeutral = runWithTriggers(0.0, 0.0);
  const vTrim = runWithTriggers(0.0, 0.95);
  assert.ok(vStall < vNeutral - 0.8, `Expected stall (${vStall.toFixed(2)}) slower than neutral (${vNeutral.toFixed(2)})`);
  assert.ok(vTrim > vNeutral + 0.35, `Expected trim (${vTrim.toFixed(2)}) faster than neutral (${vNeutral.toFixed(2)})`);
  console.log(`PASS 5: Trigger stall/trim (stall=${vStall.toFixed(2)}, neutral=${vNeutral.toFixed(2)}, trim=${vTrim.toFixed(2)} m/s)`);
}

function testWavePresetScaling() {
  const settings = new GameSettings();
  const wf = new WaveField(settings);

  settings.wavePresetIndex = 0; // Morning Glide (1.6m)
  const pts0 = wf.getActivePeelPoints(15.0);
  const hSmall = wf.sampleHeight(pts0[0].x - 5.0, pts0[0].z, 15.0);

  settings.wavePresetIndex = 3; // Outer Bay (4.0m)
  const pts3 = wf.getActivePeelPoints(15.0);
  const hMax = wf.sampleHeight(pts3[0].x - 5.0, pts3[0].z, 15.0);

  assert.ok(hMax > hSmall * 1.9, `Expected Outer Bay (${hMax.toFixed(2)}m) >> Morning Glide (${hSmall.toFixed(2)}m)`);
  console.log(`PASS 6: Preset scaling (Morning Glide=${hSmall.toFixed(2)}m -> Outer Bay=${hMax.toFixed(2)}m)`);
}

testRightHanderBayPeelAndReefDepth();
testCleanCorduroyFace();
testMiniMalAutoDropInAndLongRide();
testMiniMalFlowPumpBoost();
testTriggerStallAndTrim();
testWavePresetScaling();
console.log('ALL TRADE WIND TESTS PASSED');
