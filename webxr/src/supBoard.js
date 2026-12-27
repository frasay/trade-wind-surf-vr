import { buildQuiverBoardMeshGroup } from './boardBuilder.js';
import * as THREE from 'three';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * Trade Wind — 7'6" Vintage Mini Mal (2+1 Fin Cluster):
 * - Full rounded Malibu nose, wide forgiving mid-section, tall swept single center fin + 2 side-bites.
 * - Built for effortless early glide, sweeping rail-to-rail soul-arches, and ultra-long 242m bay rides.
 * - Warm sunlit balsa triple-stringer & jade-turquoise/hibiscus-gold PBR fiberglass resin wrap.
 */
export class SupBoard {
  constructor(waveField, coastalEnv, settings) {
    this.waveField = waveField;
    this.coastalEnv = coastalEnv;
    this.settings = settings;

    this.boardLength = 2.28; // 7'6" vintage Mini Mal
    this.boardWidth = 0.56;

    this.gravitySlopeGain = 26.5;
    this.planingBoostGain = 25.0;
    this.forwardDragCoeff = 0.13;
    this.finLateralGrip = 7.8;
    this.carveTurnGain = 0.56; // Smooth, flowing Malibu sweeping carves
    this.yawDamping = 3.4;
    this.maxSurfSpeed = 15.6;

    this.group = new THREE.Group();
    this.visualRoot = new THREE.Group();
    this.group.add(this.visualRoot);

    this.velocity = new THREE.Vector3();
    this.yaw = Math.PI - 0.24;
    this.yawRate = 0.0;
    this.visualPitch = 0.0;
    this.visualRoll = 0.0;
    this.deckHeightY = 0.0;

    this.armCarveInput = 0.0;
    this._prevCarveInput = 0.0;
    this.pumpBoost = 0.0;
    this.armSpreadFactor = 0.8;
    this.assistYawInput = 0.0;
    this.stallInput = 0.0;
    this.trimInput = 0.0;

    this.isWaitingOutBack = true;
    this.isRidingWave = false;
    this.isInBarrel = false;
    this.isWipedOut = false;
    this._wipeoutTimer = 0.0;
    this._bayIdleTimer = 0.0;
    this._curtainCooldown = 0.0;
    this._balance = 1.0;
    this._lastFramePos = new THREE.Vector3();

    this.onWaveCaught = null;
    this.onBarrelEntered = null;
    this.onBarrelExited = null;
    this.onFoamCurtainHit = null;
    this.onWipedOut = null;
    this.onReset = null;
    this.onBuoyBounce = null;
    this._buoyCooldown = 0.0;

    this._buildVisual();
    this._activeBoardId = this.settings ? this.settings.selectedBoardId : null;
    this._isFinlessDrift = this._activeBoardId === 'alaia-54';
    if (this.settings && this.settings.onChange) {
      this.settings.onChange(() => {
        if (this.settings.selectedBoardId && this.settings.selectedBoardId !== this._activeBoardId) {
          this.applyBoardSpec(this.settings.getBoardSpec());
        }
      });
    }
    this._buildWakeSpray();
    this.resetToLineup();

    if (this.settings) {
      this.settings.onChange(() => this.resetToLineup());
    }
  }

  get position() {
    return this.group.position;
  }

  getForwardXZ() {
    return new THREE.Vector3(-Math.sin(this.yaw), 0.0, -Math.cos(this.yaw)).normalize();
  }

  getRightXZ() {
    return new THREE.Vector3(Math.cos(this.yaw), 0.0, -Math.sin(this.yaw)).normalize();
  }

  resetToLineup() {
    const bdir = this.settings ? this.settings.breakDirection : 1.0;
    if (this.waveField) {
      const spawn = this.waveField.getLineupSpawnPosition();
      this.group.position.copy(spawn);
      this.deckHeightY = spawn.y;
    } else {
      this.group.position.set(14.0 * bdir, 0.0, -18.0);
      this.deckHeightY = 0.0;
    }

    this.yaw = Math.PI - 0.24 * bdir;
    this.yawRate = 0.0;
    this.velocity.set(0, 0, 0);
    this.visualPitch = 0.0;
    this.visualRoll = 0.0;
    this.stallInput = 0.0;
    this.trimInput = 0.0;
    this.pumpBoost = 0.0;
    this._prevCarveInput = 0.0;
    this.isWaitingOutBack = true;
    this.isRidingWave = false;
    this.isWipedOut = false;
    this._wipeoutTimer = 0.0;
    this._bayIdleTimer = 0.0;
    this._curtainCooldown = 0.0;
    this._balance = 1.0;
    this._lastFramePos.copy(this.group.position);
    this._applyVisualTransform();

    if (this.settings) {
      this.settings.recordRideFinished();
      this.settings.rideState = 'OUT BACK';
      this.settings.pumpBoost = 0.0;
      this.settings.balanceStability = 1.0;
    }
    if (this.onReset) this.onReset();
  }

  triggerWipeout(reason = 'wave') {
    if (this.isWipedOut) return;
    this.isWipedOut = true;
    this._wipeoutTimer = 1.55;
    this.isRidingWave = false;
    this.isWaitingOutBack = false;
    this.pumpBoost = 0.0;
    this.velocity.multiplyScalar(reason === 'rock' ? -0.18 : 0.28);
    if (this.settings) {
      this.settings.recordRideFinished();
      this.settings.rideState = 'WIPEOUT';
      this.settings.pumpBoost = 0.0;
    }
    if (this.onWipedOut) this.onWipedOut(reason);
  }

  step(delta) {
    if (!this.waveField) return;
    const fwd = this.getForwardXZ();
    const right = this.getRightXZ();

    const pos = this.group.position;
    const halfL = this.boardLength * 0.45;
    const halfW = this.boardWidth * 0.48;

    const sCenter = this.waveField.sampleFull(pos.x, pos.z);
    const hNose = this.waveField.sampleHeight(pos.x + fwd.x * halfL, pos.z + fwd.z * halfL);
    const hTail = this.waveField.sampleHeight(pos.x - fwd.x * halfL, pos.z - fwd.z * halfL);
    const hRight = this.waveField.sampleHeight(pos.x + right.x * halfW, pos.z + right.z * halfW);
    const hLeft = this.waveField.sampleHeight(pos.x - right.x * halfW, pos.z - right.z * halfW);

    const waveH = sCenter.height;
    const waterVel = sCenter.waterVelocity;
    const foam = sCenter.foam;
    const faceEnergy = sCenter.faceEnergy;

    if (this.isWipedOut) {
      this._wipeoutTimer -= delta;
      this.velocity.lerp(waterVel.clone().multiplyScalar(0.25), clamp(delta * 4.0, 0, 1));
      this.yawRate = lerp(this.yawRate, 0.0, clamp(delta * 4.0, 0, 1));
      this._finishStep(delta, waveH, hNose, hTail, hRight, hLeft, fwd, faceEnergy);
      if (this._wipeoutTimer <= 0.0) {
        this.resetToLineup();
      }
      return;
    }

    const pitchSlope = (hTail - hNose) / (2.0 * halfL);
    const rollSlope = (hLeft - hRight) / (2.0 * halfW);

    // Early, effortless Mini Mal glide entry!
    if (this.isWaitingOutBack) {
      const lineupPos = this.waveField.getLineupSpawnPosition();
      const bdir = this.settings ? this.settings.breakDirection : 1.0;
      const targetYaw = Math.PI - 0.24 * bdir;

      if ((faceEnergy > 0.12 && pitchSlope > 0.025) || (waveH > 0.60 && pitchSlope > 0.05)) {
        this.isWaitingOutBack = false;
        this.velocity.copy(fwd.clone().multiplyScalar(7.4));
      } else {
        pos.x = lerp(pos.x, lineupPos.x, clamp(delta * 1.8, 0, 1));
        pos.z = lerp(pos.z, lineupPos.z, clamp(delta * 1.8, 0, 1));
        this.yaw = lerp(this.yaw, targetYaw, clamp(delta * 2.5, 0, 1));
        this.velocity.multiplyScalar(Math.exp(-3.0 * delta));
        this._finishStep(delta, waveH, hNose, hTail, hRight, hLeft, fwd, faceEnergy);
        return;
      }
    }

    const stall = clamp(this.stallInput, 0.0, 1.0);
    const trim = clamp(this.trimInput, 0.0, 1.0);
    const carveSens = this.settings ? this.settings.carveSensitivity : 1.05;
    const effCarve = clamp(this.armCarveInput * carveSens, -1.5, 1.5);

    // Rail-to-Rail Kinetic Exchange ("trading rail for rail")
    const carveRate = Math.abs(effCarve - this._prevCarveInput) / Math.max(delta, 0.008);
    this._prevCarveInput = effCarve;
    const onWaveSupport = faceEnergy > 0.12 || this.isRidingWave;
    if (onWaveSupport && stall < 0.25) {
      const transitionGain = clamp((carveRate - 0.32) * 0.36, 0.0, 1.2);
      const railEngageGain = Math.abs(effCarve) > 0.26 ? Math.abs(effCarve) * 0.18 : 0.0;
      this.pumpBoost = clamp(this.pumpBoost + (transitionGain + railEngageGain) * delta, 0.0, 1.0);
    }
    this.pumpBoost *= Math.exp(-(0.45 + stall * 1.6) * delta);

    const relVel = this.velocity.clone().addScaledVector(waterVel, -0.55);
    const vFwd = relVel.dot(fwd);
    const vLat = relVel.dot(right);
    const speedFwd = this.velocity.dot(fwd);

    const accel = new THREE.Vector3();
    const stallDriveScale = 1.0 - stall * 0.44;
    accel.addScaledVector(fwd, pitchSlope * this.gravitySlopeGain * stallDriveScale);
    accel.addScaledVector(right, rollSlope * this.gravitySlopeGain * 0.35);

    if (faceEnergy > 0.13 && pitchSlope > 0.02) {
      const catchBoost = faceEnergy * clamp(pitchSlope * 3.0, 0.24, 1.45) * this.planingBoostGain * stallDriveScale;
      accel.addScaledVector(fwd, catchBoost);
      accel.z += faceEnergy * 3.1 * stallDriveScale;
    }

    if (this.pumpBoost > 0.03 && onWaveSupport) {
      const waveSupport = clamp(faceEnergy * 2.2 + 0.35, 0.35, 1.0);
      accel.addScaledVector(fwd, this.pumpBoost * 4.4 * waveSupport * stallDriveScale);
    }

    if (trim > 0.02 && onWaveSupport) {
      const waveSupport = clamp(faceEnergy * 2.2 + 0.35, 0.35, 1.0);
      accel.addScaledVector(fwd, trim * 5.0 * waveSupport);
    }

    if (foam > 0.55) {
      accel.z += foam * 2.2;
    }

    const effForwardDrag = this.forwardDragCoeff * (1.0 - trim * 0.26 - this.pumpBoost * 0.20) + stall * 1.48;
    const effQuadDrag = 0.013 * (1.0 - trim * 0.22 - this.pumpBoost * 0.18) + stall * 0.072;
    const effFinGrip = this.finLateralGrip * (1.0 + stall * 0.35);
    accel.addScaledVector(fwd, -(vFwd * effForwardDrag + vFwd * Math.abs(vFwd) * effQuadDrag));
    accel.addScaledVector(right, -(vLat * effFinGrip));

    const speedForCarve = clamp(Math.abs(speedFwd), 0.0, 14.0);
    const carveYawAccel = -effCarve * (0.86 + speedForCarve * this.carveTurnGain);
    const assistYawAccel = -this.assistYawInput * 1.50;

    this.yawRate += (carveYawAccel + assistYawAccel) * delta;
    this.yawRate *= Math.exp(-this.yawDamping * delta);
    this.yawRate = clamp(this.yawRate, -2.9, 2.9);
    this.yaw = wrapAngle(this.yaw + this.yawRate * delta);

    this.velocity.addScaledVector(accel, delta);
    this.velocity.y = 0.0;
    const horizSpeed = this.velocity.length();
    const effMaxSpeed = this.maxSurfSpeed + trim * 1.6 + this.pumpBoost * 2.5;
    if (horizSpeed > effMaxSpeed) {
      this.velocity.multiplyScalar(effMaxSpeed / horizSpeed);
    }

    this._buoyCooldown = Math.max(0.0, this._buoyCooldown - delta);
    if (this.coastalEnv && this.coastalEnv.lineupBuoy) {
      const buoyPos = this.coastalEnv.lineupBuoy.position;
      const dx = pos.x - buoyPos.x;
      const dz = pos.z - buoyPos.z;
      const hullR = this.coastalEnv.lineupBuoyRadius || 1.18;
      const buoyRad = hullR + Math.max(this.boardWidth * 0.95, 0.55);
      const dist = Math.hypot(dx, dz);
      if (dist < buoyRad) {
        const nx = dist > 0.001 ? dx / dist : 0.0;
        const nz = dist > 0.001 ? dz / dist : -1.0;
        pos.x = buoyPos.x + nx * (buoyRad + 0.06);
        pos.z = buoyPos.z + nz * (buoyRad + 0.06);
        const vn = this.velocity.x * nx + this.velocity.z * nz;
        const impactSpeed = Math.max(Math.abs(vn), this.velocity.length() * 0.5, 2.2);
        if (vn < 0.0) {
          const bounceImpulse = -1.65 * vn;
          this.velocity.x += nx * bounceImpulse;
          this.velocity.z += nz * bounceImpulse;
        }
        const newVn = this.velocity.x * nx + this.velocity.z * nz;
        if (newVn < 3.4) {
          this.velocity.x += nx * (3.4 - newVn);
          this.velocity.z += nz * (3.4 - newVn);
        }
        const crossSpin = fwd.x * nz - fwd.z * nx;
        this.yawRate = clamp(this.yawRate + Math.sign(crossSpin || 1) * 1.15, -3.2, 3.2);
        this.visualRoll = clamp(this.visualRoll + Math.sign(crossSpin || 1) * 0.22, -0.7, 0.7);
        if (this._buoyCooldown <= 0.0) {
          this._buoyCooldown = 0.45;
          if (this.coastalEnv.triggerBuoyBump) {
            this.coastalEnv.triggerBuoyBump(nx, nz, clamp(impactSpeed / 5.5, 0.5, 1.35));
          }
          if (this.onBuoyBounce) {
            this.onBuoyBounce(impactSpeed);
          }
        }
      }
    }

    if (this.coastalEnv && this.coastalEnv.rockColliders) {
      for (const rock of this.coastalEnv.rockColliders) {
        const dx = pos.x - rock.x;
        const dz = pos.z - rock.z;
        const rad = rock.r + 1.50;
        const dist = Math.hypot(dx, dz);
        if (dist < rad) {
          const nx = dist > 0.001 ? dx / dist : 0.0;
          const nz = dist > 0.001 ? dz / dist : -1.0;
          pos.x = rock.x + nx * rad;
          pos.z = rock.z + nz * rad;
          this.triggerWipeout('rock');
          break;
        }
      }
    }

    let drain = 0.0;
    const spreadBonus = 1.0 - clamp(this.armSpreadFactor, 0.0, 1.0) * 0.45;
    if (foam > 0.82 && Math.abs(effCarve) > 0.90) {
      drain += 0.62 * spreadBonus;
    }
    if (foam > 0.92 && speedFwd < 2.2) {
      drain += 0.50;
    }

    if (drain > 0.0) this._balance = Math.max(0.0, this._balance - drain * delta);
    else this._balance = Math.min(1.0, this._balance + 0.50 * delta);

    if (this._balance <= 0.02) {
      this.triggerWipeout();
    }

    const ridingNow =
      (faceEnergy > 0.18 && speedFwd > 3.6) ||
      (this.isRidingWave && speedFwd > 2.6 && (faceEnergy > 0.09 || foam > 0.25));
    if (ridingNow && !this.isRidingWave) {
      this.isRidingWave = true;
      if (this.settings) this.settings.wavesCaught += 1;
      if (this.onWaveCaught) this.onWaveCaught();
    } else if (!ridingNow && this.isRidingWave) {
      this.isRidingWave = false;
      this.isInBarrel = false;
      if (this.settings) this.settings.recordRideFinished();
    }

    if (!this.isRidingWave && !this.isWaitingOutBack && (pos.z > 204.0 || speedFwd < 1.5)) {
      this._bayIdleTimer += delta;
      if (this._bayIdleTimer > 2.8) {
        this.resetToLineup();
        return;
      }
    } else {
      this._bayIdleTimer = 0.0;
    }

    this._finishStep(delta, waveH, hNose, hTail, hRight, hLeft, fwd, faceEnergy);
  }

  _finishStep(delta, waveH, hNose, hTail, hRight, hLeft, fwd, faceEnergy) {
    const pos = this.group.position;
    pos.x = clamp(pos.x + this.velocity.x * delta, -255.0, 255.0);
    pos.z = clamp(pos.z + this.velocity.z * delta, -90.0, 236.0);
    this.deckHeightY = lerp(this.deckHeightY, waveH + 0.048, clamp(delta * 14.5, 0, 1));
    pos.y = this.deckHeightY;

    const halfL = this.boardLength * 0.45;
    const halfW = this.boardWidth * 0.48;
    const speedFactor = clamp(this.velocity.length() / 7.5, 0.15, 1.0);
    const weightShiftPitch = (this.stallInput * 0.17 - this.trimInput * 0.08) * speedFactor;
    const targetPitch = clamp(Math.atan2(hNose - hTail, 2.0 * halfL) + weightShiftPitch, -0.78, 0.72);
    const targetRollWave = Math.atan2(hLeft - hRight, 2.0 * halfW);
    const carveBank = -this.armCarveInput * speedFactor * 0.40;
    const targetRoll = clamp(targetRollWave + carveBank, -0.66, 0.66);

    this.visualPitch = lerp(this.visualPitch, targetPitch, clamp(delta * 11.0, 0, 1));
    this.visualRoll = lerp(this.visualRoll, targetRoll, clamp(delta * 11.0, 0, 1));
    this._applyVisualTransform();
    this._updateWakeSpray(delta);

    const speed = this.velocity.length();
    if (this.settings) {
      this.settings.boardSpeedMps = speed;
      this.settings.pumpBoost = this.pumpBoost;
      this.settings.balanceStability = this._balance;
      if (speed > this.settings.topSpeedMps) this.settings.topSpeedMps = speed;
      if (this.isWipedOut) {
        this.settings.rideState = 'WIPEOUT';
      } else if (this.isRidingWave && this.pumpBoost > 0.42) {
        this.settings.rideState = 'FLOWING!';
        this.settings.currentRideTime += delta;
        this.settings.currentRideDistance += pos.distanceTo(this._lastFramePos);
      } else if (this.isRidingWave) {
        this.settings.rideState = 'GLIDING';
        this.settings.currentRideTime += delta;
        this.settings.currentRideDistance += pos.distanceTo(this._lastFramePos);
      } else if (this.isWaitingOutBack) {
        this.settings.rideState = 'OUT BACK';
      } else if (faceEnergy > 0.14 && this.velocity.dot(fwd) > 2.0) {
        this.settings.rideState = 'DROP-IN';
      } else {
        this.settings.rideState = 'CRUISING';
      }
    }
    this._lastFramePos.copy(pos);
  }

  _applyVisualTransform() {
    this.group.rotation.set(0, this.yaw, 0);
    this.visualRoot.rotation.set(this.visualPitch, 0, this.visualRoll);
  }

  applyBoardSpec(spec) {
    if (!spec) return;
    this._activeBoardId = spec.id;
    this.boardLength = spec.length;
    this.boardWidth = spec.width;
    if (spec.physics) {
      this.gravitySlopeGain = spec.physics.gravitySlopeGain;
      this.planingBoostGain = spec.physics.planingBoostGain;
      this.forwardDragCoeff = spec.physics.forwardDragCoeff;
      this.finLateralGrip = spec.physics.finLateralGrip;
      this.carveTurnGain = spec.physics.carveTurnGain;
      this.yawDamping = spec.physics.yawDamping;
      this.maxSurfSpeed = spec.physics.maxSurfSpeed;
      this._isFinlessDrift = Boolean(spec.physics.finlessDrift);
    }
    for (let i = this.visualRoot.children.length - 1; i >= 0; i--) {
      const child = this.visualRoot.children[i];
      if (child !== this._wakeMesh) {
        this.visualRoot.remove(child);
      }
    }
    this.visualRoot.add(buildQuiverBoardMeshGroup(spec));
  }

  _buildVisual() {
    // 7'6" Vintage Mini Mal (2+1) with balsa triple-stringer & jade/hibiscus-gold PBR resin wrap
    const hullGeo = this._createSurfboardGeometry();
    const { albedoTex, roughTex } = this._createBoardTextures();

    const hullMat = new THREE.MeshPhysicalMaterial({
      color: albedoTex ? 0xffffff : 0xf4ebd2,
      map: albedoTex || null,
      roughnessMap: roughTex || null,
      roughness: roughTex ? 1.0 : 0.16,
      metalness: 0.04,
      clearcoat: 0.86,
      clearcoatRoughness: 0.12,
    });
    const hullMesh = new THREE.Mesh(hullGeo, hullMat);
    this.visualRoot.add(hullMesh);

    const plugMat = new THREE.MeshStandardMaterial({ color: 0x2e2016, roughness: 0.50 });
    const leashPlug = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.010, 12), plugMat);
    leashPlug.position.set(0, 0.052, 1.02);
    this.visualRoot.add(leashPlug);

    // Classic 2+1 Honey-Amber Resin Fin Cluster (tall swept single center fin + 2 nimble side-bites)
    const finMat = new THREE.MeshPhysicalMaterial({
      color: 0xc27a24,
      roughness: 0.16,
      metalness: 0.04,
      transparent: true,
      opacity: 0.88,
      clearcoat: 0.88,
    });

    const centerFin = new THREE.Mesh(this._createMiniMalFinGeometry(0.18, 0.20, 0.012), finMat);
    centerFin.position.set(0, 0.002, 0.90);
    this.visualRoot.add(centerFin);

    const sideBiteGeo = this._createMiniMalFinGeometry(0.105, 0.095, 0.008);
    const biteL = new THREE.Mesh(sideBiteGeo, finMat);
    biteL.position.set(-0.155, 0.004, 0.68);
    biteL.rotation.z = 0.09;
    biteL.rotation.y = 0.05;

    const biteR = new THREE.Mesh(sideBiteGeo, finMat);
    biteR.position.set(0.155, 0.004, 0.68);
    biteR.rotation.z = -0.09;
    biteR.rotation.y = -0.05;
    this.visualRoot.add(biteL, biteR);
  }

  _createBoardTextures() {
    if (typeof document === 'undefined') return { albedoTex: null, roughTex: null };

    const W = 1024;
    const H = 512;

    // --- 1. Albedo Canvas: Warm Cream-Balsa Triple-Stringer + Tropical Jade & Hibiscus-Gold Dip ---
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');

    const baseGrad = ctx.createLinearGradient(0, 0, 0, H);
    baseGrad.addColorStop(0.0, '#14887e');
    baseGrad.addColorStop(0.11, '#2ec2b0');
    baseGrad.addColorStop(0.18, '#f5ebd1');
    baseGrad.addColorStop(0.50, '#fcf6e6');
    baseGrad.addColorStop(0.82, '#f5ebd1');
    baseGrad.addColorStop(0.89, '#2ec2b0');
    baseGrad.addColorStop(1.0, '#14887e');
    ctx.fillStyle = baseGrad;
    ctx.fillRect(0, 0, W, H);

    // Subtle fiberglass cloth weave
    ctx.fillStyle = 'rgba(110, 88, 55, 0.03)';
    for (let x = 0; x < W; x += 6) ctx.fillRect(x, 0, 1, H);
    for (let y = 0; y < H; y += 6) ctx.fillRect(0, y, W, 1);

    // Classic 1960s/70s Malibu nose & tail resin dip (Tropical Jade · Sunlit Gold · Hibiscus Coral)
    ctx.save();
    ctx.fillStyle = '#14887e';
    ctx.fillRect(0, 0, W * 0.16, H);
    ctx.fillStyle = '#f2b83a';
    ctx.fillRect(W * 0.16, 0, W * 0.025, H);
    ctx.fillStyle = '#e45c3e';
    ctx.fillRect(W * 0.185, 0, W * 0.015, H);

    ctx.fillStyle = '#14887e';
    ctx.fillRect(W * 0.84, 0, W * 0.16, H);
    ctx.fillStyle = '#f2b83a';
    ctx.fillRect(W * 0.815, 0, W * 0.025, H);
    ctx.fillStyle = '#e45c3e';
    ctx.fillRect(W * 0.80, 0, W * 0.015, H);
    ctx.restore();

    // Vintage triple-stringer (wide honey-balsa center + 2 slender cedar side stringers!)
    const cy = H * 0.5;
    ctx.fillStyle = '#d49d56';
    ctx.fillRect(0, cy - 16, W, 32);
    ctx.fillStyle = '#68391a';
    ctx.fillRect(0, cy - 18, W, 4);
    ctx.fillRect(0, cy + 14, W, 4);
    ctx.fillRect(0, cy - 72, W, 4);
    ctx.fillRect(0, cy + 68, W, 4);

    // Vintage South Pacific shaper medallion facing the surfer
    ctx.save();
    ctx.translate(W * 0.31, cy);
    ctx.rotate(Math.PI * 0.5);
    ctx.fillStyle = '#0d3f48';
    ctx.beginPath();
    ctx.ellipse(0, 0, 64, 34, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#f2b83a';
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.fillStyle = '#fcf6e6';
    ctx.font = 'bold 16.5px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('TRADE WIND', 0, -7);
    ctx.fillStyle = '#f2b83a';
    ctx.font = 'bold 10.5px monospace';
    ctx.fillText("7'6\" MINI MAL", 0, 11);
    ctx.restore();

    // Hand-rubbed surf wax bumps over generous Mini Mal stance deck
    for (let i = 0; i < 660; i++) {
      const wx = W * (0.30 + ((i * 73) % 480) / 1000.0);
      const wy = H * (0.14 + ((i * 197) % 720) / 1000.0);
      const r = 1.5 + (i % 4) * 1.4;
      ctx.fillStyle = `rgba(255, 253, 246, ${(0.12 + (i % 5) * 0.03).toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(wx, wy, r, 0, Math.PI * 2);
      ctx.fill();
    }

    const rc = document.createElement('canvas');
    rc.width = 512;
    rc.height = 256;
    const rctx = rc.getContext('2d');
    rctx.fillStyle = '#222222';
    rctx.fillRect(0, 0, 512, 256);

    for (let i = 0; i < 1200; i++) {
      const wx = 512 * (0.30 + ((i * 79) % 480) / 1000.0);
      const wy = 256 * (0.14 + ((i * 193) % 720) / 1000.0);
      const r = 2.0 + (i % 5) * 1.7;
      rctx.fillStyle = `rgba(214, 214, 214, ${(0.34 + (i % 4) * 0.12).toFixed(2)})`;
      rctx.beginPath();
      rctx.arc(wx, wy, r, 0, Math.PI * 2);
      rctx.fill();
    }

    const albedoTex = new THREE.CanvasTexture(c);
    albedoTex.colorSpace = THREE.SRGBColorSpace;
    albedoTex.anisotropy = 4;

    const roughTex = new THREE.CanvasTexture(rc);
    roughTex.anisotropy = 4;

    return { albedoTex, roughTex };
  }

  _createMiniMalFinGeometry(baseLen, depth, thick) {
    // Classic sweeping Malibu single-fin / side-bite dolphin foil
    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    shape.bezierCurveTo(baseLen * 0.36, -depth * 0.44, baseLen * 0.78, -depth * 0.94, baseLen * 1.12, -depth);
    shape.bezierCurveTo(baseLen * 0.98, -depth * 0.58, baseLen * 0.84, -depth * 0.24, baseLen * 0.76, 0);
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: thick,
      bevelEnabled: true,
      bevelThickness: thick * 0.28,
      bevelSize: thick * 0.22,
      bevelSegments: 2,
    });
    geo.translate(-baseLen * 0.38, 0, -thick * 0.5);
    geo.rotateY(-Math.PI * 0.5);
    geo.computeVertexNormals();
    return geo;
  }

  _createSurfboardGeometry() {
    // 14-station x 24-ring lofted 7'6" Vintage Mini Mal with full rounded Malibu nose & forgiving rails
    const stations = [
      { z: -1.14, hw: 0.068, rk: 0.118, th: 0.026 }, // Full rounded Malibu nose!
      { z: -1.04, hw: 0.168, rk: 0.076, th: 0.048 },
      { z: -0.90, hw: 0.228, rk: 0.046, th: 0.064 },
      { z: -0.72, hw: 0.262, rk: 0.024, th: 0.076 },
      { z: -0.50, hw: 0.278, rk: 0.010, th: 0.084 },
      { z: -0.26, hw: 0.282, rk: 0.002, th: 0.086 }, // Generous wide gliding mid-section
      { z:  0.00, hw: 0.280, rk: 0.000, th: 0.086 },
      { z:  0.26, hw: 0.272, rk: 0.002, th: 0.082 },
      { z:  0.50, hw: 0.252, rk: 0.008, th: 0.074 },
      { z:  0.72, hw: 0.222, rk: 0.016, th: 0.064 },
      { z:  0.90, hw: 0.184, rk: 0.026, th: 0.050 },
      { z:  1.04, hw: 0.142, rk: 0.036, th: 0.034 },
      { z:  1.14, hw: 0.092, rk: 0.044, th: 0.022 }, // Classic rounded Malibu squash tail
    ];
    const ringPts = 24;
    const zMin = stations[0].z;
    const zMax = stations[stations.length - 1].z;

    const verts = [];
    const uvs = [];
    const indices = [];

    for (let i = 0; i < stations.length; i++) {
      const st = stations[i];
      const u = (st.z - zMin) / (zMax - zMin);
      const ht = st.th * 0.5;
      for (let j = 0; j < ringPts; j++) {
        const ang = (j / ringPts) * Math.PI * 2;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        const x = ca * st.hw;
        let y = sa * ht + st.rk;
        if (sa > 0) y = lerp(y, st.rk + ht * 0.88, 0.40);
        else y = lerp(y, st.rk - ht * 0.84, 0.22);

        verts.push(x, y, st.z);
        const v = (x / Math.max(st.hw, 0.04)) * 0.46 + 0.5;
        uvs.push(clamp(u, 0, 1), clamp(v, 0, 1));
      }
    }

    for (let i = 0; i < stations.length - 1; i++) {
      for (let j = 0; j < ringPts; j++) {
        const jn = (j + 1) % ringPts;
        const a = i * ringPts + j;
        const b = (i + 1) * ringPts + j;
        const c = (i + 1) * ringPts + jn;
        const d = i * ringPts + jn;
        indices.push(a, c, b);
        indices.push(a, d, c);
      }
    }

    const noseIdx = verts.length / 3;
    verts.push(0, stations[0].rk + 0.008, zMin - 0.024);
    uvs.push(0.0, 0.5);
    for (let j = 0; j < ringPts; j++) {
      const jn = (j + 1) % ringPts;
      indices.push(noseIdx, j, jn);
    }

    const tailIdx = verts.length / 3;
    const last = stations.length - 1;
    verts.push(0, stations[last].rk + 0.004, zMax + 0.014);
    uvs.push(1.0, 0.5);
    for (let j = 0; j < ringPts; j++) {
      const jn = (j + 1) % ringPts;
      indices.push(tailIdx, last * ringPts + jn, last * ringPts + j);
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geom.setIndex(indices);
    geom.computeVertexNormals();
    return geom;
  }

  _buildWakeSpray() {
    this._wakeCount = 60;
    const geo = new THREE.IcosahedronGeometry(0.082, 0);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xfffaf0,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
    });
    this._wakeMesh = new THREE.InstancedMesh(geo, mat, this._wakeCount);
    this._wakeMesh.frustumCulled = false;
    this._wakeData = [];
    for (let i = 0; i < this._wakeCount; i++) {
      this._wakeData.push({ pos: new THREE.Vector3(), vel: new THREE.Vector3(), life: Math.random() });
    }
    this._dummy = new THREE.Object3D();
    this.visualRoot.add(this._wakeMesh);
  }

  _updateWakeSpray(delta) {
    const speed = this.velocity.length();
    const stall = clamp(this.stallInput, 0.0, 1.0);
    const carveMag = Math.abs(this.armCarveInput);
    const carveDir = Math.sign(this.armCarveInput || 0);
    const active = speed > 2.2 && !this.isWipedOut;

    for (let i = 0; i < this._wakeCount; i++) {
      const w = this._wakeData[i];
      w.life += delta * (2.0 + stall * 0.8 + carveMag * 0.65);
      if (w.life >= 1.0 && active) {
        const fanBias = carveMag > 0.24 ? -carveDir * (0.20 + carveMag * 0.28) : 0.0;
        w.pos.set(
          fanBias + (Math.random() - 0.5) * (0.38 + stall * 0.26),
          0.02,
          0.88 + Math.random() * 0.24
        );
        w.vel.set(
          fanBias * (2.4 + speed * 0.22) + (Math.random() - 0.5) * (1.4 + stall * 1.2),
          0.80 + Math.random() * 1.35 + carveMag * 1.20 + stall * 1.15,
          1.2 + speed * 0.30 + stall * 0.85
        );
        w.life = 0.0;
      } else {
        w.vel.y -= 6.2 * delta;
        w.pos.addScaledVector(w.vel, delta);
      }
      const sc = active
        ? Math.sin(Math.min(w.life, 1.0) * Math.PI) * (1.16 + carveMag * 0.80 + stall * 0.75)
        : 0.001;
      this._dummy.position.copy(w.pos);
      this._dummy.scale.setScalar(Math.max(sc, 0.001));
      this._dummy.updateMatrix();
      this._wakeMesh.setMatrixAt(i, this._dummy.matrix);
    }
    this._wakeMesh.instanceMatrix.needsUpdate = true;
  }
}
