import { BOARD_QUIVER, getBoardSpec } from './boardQuiver.js';

// Shared settings, golden-morning trade-wind corduroy presets (1.6m-4.0m), and flowing glide telemetry.

export const WAVE_PRESETS = [
  { name: 'Morning Glide (1.6m)', scale: 0.68, steepness: 0.96 },
  { name: 'Hanalei Lines (2.4m)', scale: 1.00, steepness: 1.06 },
  { name: 'Trade Swell (3.2m)', scale: 1.34, steepness: 1.15 },
  { name: 'Outer Bay (4.0m)', scale: 1.68, steepness: 1.22 },
];

export class GameSettings {
  constructor() {
    this.wavePresetIndex = 1; // Hanalei Lines (2.4m) flowing golden-morning default
    // +1.0 = Right-hander default (peels smoothly down the bay; switchable to Left-Hander!)
    this.breakDirection = 1.0;
    this.carveSensitivity = 1.05;
    this.horizonTiltFactor = 0.0;
    this.hapticsEnabled = true;
    this.soundEnabled = true;
    this.songEnabled = true;
    this.songTitle = 'Trade Wind';

    // Live session telemetry
    this.rideState = 'OUT BACK';
    this.boardSpeedMps = 0.0;
    this.pumpBoost = 0.0;
    this.currentRideTime = 0.0;
    this.bestRideTime = 0.0;
    this.currentRideDistance = 0.0;
    this.bestRideDistance = 0.0;
    this.currentTubeTime = 0.0;
    this.bestTubeTime = 0.0;
    this.tubesCompleted = 0;
    this.isInBarrel = false;
    this.topSpeedMps = 0.0;
    this.wavesCaught = 0;
    this.balanceStability = 1.0;
    this.nextWaveEta = 0.0;
    this.isVrActive = false;

    this.defaultBoardId = 'minimal-76';
    this.selectedBoardId = this.defaultBoardId;
    this._listeners = new Set();
  }

  onChange(fn) {
    this._listeners.add(fn);
  }

  _emitChange() {
    for (const fn of this._listeners) fn();
  }

  getWaveHeightScale() {
    return WAVE_PRESETS[this.wavePresetIndex].scale;
  }

  getWaveSteepness() {
    return WAVE_PRESETS[this.wavePresetIndex].steepness;
  }

  getBarrelIntensity() {
    return 0.0;
  }

  getWavePresetName() {
    return WAVE_PRESETS[this.wavePresetIndex].name;
  }

  cycleWavePreset() {
    this.wavePresetIndex = (this.wavePresetIndex + 1) % WAVE_PRESETS.length;
    this._emitChange();
  }

  toggleBreakDirection() {
    this.breakDirection = -this.breakDirection;
    this._emitChange();
  }

  cycleCarveSensitivity() {
    if (this.carveSensitivity < 0.85) this.carveSensitivity = 1.05;
    else if (this.carveSensitivity < 1.25) this.carveSensitivity = 1.35;
    else this.carveSensitivity = 0.75;
    this._emitChange();
  }

  cycleHorizonTilt() {
    if (this.horizonTiltFactor < 0.05) this.horizonTiltFactor = 0.15;
    else if (this.horizonTiltFactor < 0.25) this.horizonTiltFactor = 0.30;
    else this.horizonTiltFactor = 0.0;
    this._emitChange();
  }

  toggleSound() {
    this.soundEnabled = !this.soundEnabled;
    this._emitChange();
  }

  toggleSong() {
    this.songEnabled = !this.songEnabled;
    this._emitChange();
  }

  setSongTitle(title) {
    this.songTitle = title || 'Trade Wind';
    this._emitChange();
  }

  recordTubeFinished() {
    this.currentTubeTime = 0.0;
    this.isInBarrel = false;
  }

  recordRideFinished() {
    if (this.currentRideTime > this.bestRideTime) {
      this.bestRideTime = this.currentRideTime;
    }
    if (this.currentRideDistance > this.bestRideDistance) {
      this.bestRideDistance = this.currentRideDistance;
    }
    this.recordTubeFinished();
    this.currentRideTime = 0.0;
    this.currentRideDistance = 0.0;
  }

  getBoardSpec() {
    return getBoardSpec(this.selectedBoardId || this.defaultBoardId);
  }

  setBoardById(boardId) {
    if (!boardId || boardId === this.selectedBoardId) return;
    this.selectedBoardId = boardId;
    this._emitChange();
  }

  cycleBoard(dir = 1) {
    const idx = BOARD_QUIVER.findIndex((b) => b.id === this.selectedBoardId);
    const next = ((idx + dir) % BOARD_QUIVER.length + BOARD_QUIVER.length) % BOARD_QUIVER.length;
    this.selectedBoardId = BOARD_QUIVER[next].id;
    this._emitChange();
  }
}
