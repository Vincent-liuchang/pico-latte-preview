const SIZE = 96;
const LAST = SIZE - 1;
const CENTER = LAST / 2;
const WALL = CENTER - 1.2;
const CELLS = SIZE * SIZE;
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const ramp = (value, low, high) => {
  const t = clamp((value - low) / (high - low), 0, 1);
  return t * t * (3 - 2 * t);
};
const blend = (a, b, t) => a + (b - a) * t;
const buffer = () => new Float32Array(CELLS);

function sample(grid, x, y) {
  const col = x | 0;
  const row = y | 0;
  const start = row * SIZE + col;
  const fx = x - col;
  const fy = y - row;
  return blend(blend(grid[start], grid[start + 1], fx),
    blend(grid[start + SIZE], grid[start + SIZE + 1], fx), fy);
}

export class CupSurface {
  constructor(canvas, onChange) {
    this.context = canvas.getContext('2d', { alpha: false });
    this.rasterSide = canvas.width;
    this.pixels = this.context.createImageData(canvas.width, canvas.height);
    this.onChange = onChange;
    this.velocityX = [buffer(), buffer()];
    this.velocityZ = [buffer(), buffer()];
    this.foam = [buffer(), buffer()];
    this.thread = [buffer(), buffer()];
    this.mix = [buffer(), buffer()];
    this.crema = [buffer(), buffer()];
    this.bulge = [buffer(), buffer()];
    this.basis = buffer();
    this.limitedFoam = buffer();
    this.foamMin = buffer();
    this.foamMax = buffer();
    this.correctedCrema = buffer();
    this.cremaLower = buffer();
    this.cremaUpper = buffer();
    this.mask = new Uint8Array(CELLS);
    this.indices = [];
    this.grain = new Float32Array(canvas.width * canvas.height);
    for (let row = 1; row < LAST; row++) {
      for (let col = 1; col < LAST; col++) {
        const i = row * SIZE + col;
        const nx = (col - CENTER) / WALL;
        const nz = (row - CENTER) / WALL;
        const radius = Math.hypot(nx, nz);
        this.basis[i] = clamp(0.64 + 0.12 * Math.sin(8 * nx + 4 * nz + 2 * Math.cos(7 * nz))
          + 0.09 * Math.cos(16 * nx - 13 * nz) + 0.23 * ramp(radius, 0.73, 0.98), 0, 1);
        if (radius <= 1) {
          this.indices.push(i);
          this.mask[i] = 1;
        }
      }
    }
    let seed = 317;
    for (let i = 0; i < this.grain.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      this.grain[i] = seed / 4294967296 - 0.5;
    }
    this.reset();
  }

  reset() {
    for (const pair of [this.velocityX, this.velocityZ, this.foam, this.thread, this.mix, this.bulge]) {
      pair[0].fill(0);
      pair[1].fill(0);
    }
    this.crema[0].set(this.basis);
    this.crema[1].set(this.basis);
    this.bulkMilk = 0;
    this.timeUntilDraw = 0;
    this.accumulator = 0;
    this.lastImpact = null;
    this.travelX = 0;
    this.travelZ = 0;
    this.dryTime = 0;
    this.cutCarry = 0;
    this.filteredRate = 0;
    this.render();
  }

  inject(dt, { x, z, rate: deliveredRate, height, speed, streamX, streamZ }) {
    const gx = CENTER + x * WALL;
    const gz = CENTER + z * WALL;
    const old = this.lastImpact;
    this.lastImpact = { x, z };
    const interval = dt + this.dryTime;
    this.dryTime = 0;
    const strokeX = old ? clamp((x - old.x) / interval, -8, 8) : 0;
    const strokeZ = old ? clamp((z - old.z) / interval, -8, 8) : 0;
    const travel = Math.hypot(strokeX, strokeZ);
    // Preserve the deposited volume without sizing the jet from any one frame.
    this.filteredRate = blend(this.filteredRate || deliveredRate, deliveredRate, 1 - Math.exp(-19 * interval));
    const rate = clamp(this.filteredRate, 0, 9.5);
    const follow = 1 - Math.exp(-4.8 * dt);
    this.travelX = blend(this.travelX, strokeX, follow);
    this.travelZ = blend(this.travelZ, strokeZ, follow);
    const flowX = streamX * 3.3 - this.travelX * 0.9;
    const flowZ = streamZ * 3.3 - this.travelZ * 0.9;
    const directionStrength = Math.hypot(flowX, flowZ);
    const dirX = directionStrength > 0.03 ? flowX / directionStrength : 0;
    const dirZ = directionStrength > 0.03 ? flowZ / directionStrength : -1;
    const strokeDirX = travel > 0.03 ? strokeX / travel : 0;
    const strokeDirZ = travel > 0.03 ? strokeZ / travel : 1;
    const strokeCells = Math.min(5, travel * interval * WALL);
    const amount = deliveredRate * dt;

    // The narrow jet can enter the coffee; only the surviving surface fraction
    // displaces the crema as a sheet. A narrow moving jet also pulls a seam.
    const plunge = ramp(height, 0.55, 4.7 + rate * 0.14) * 0.90
      + ramp(speed, 0.58, 1.45) * 0.10;
    const surfaceShare = (1 - plunge) ** 2.6;
    const cutIntent = ramp(travel, 0.48, 1.4) * ramp(height, 2.2, 4.5)
      * (1 - ramp(height, 7.2, 11.5));
    const foam = this.foam[0];
    const nearFoam = cutIntent > 0 ? Math.max(
      sample(foam, clamp(gx, 1, LAST - 1), clamp(gz, 1, LAST - 1)),
      sample(foam, clamp(gx + 1.7 * strokeDirZ, 1, LAST - 1), clamp(gz - 1.7 * strokeDirX, 1, LAST - 1)),
      sample(foam, clamp(gx - 1.7 * strokeDirZ, 1, LAST - 1), clamp(gz + 1.7 * strokeDirX, 1, LAST - 1)),
    ) : 0;
    // A short tail survives as the narrow stream exits the existing foam.
    this.cutCarry = Math.max(this.cutCarry * Math.exp(-3.5 * interval), ramp(nearFoam, 0.020, 0.23));
    const drawCut = cutIntent * (0.18 + 0.82 * this.cutCarry);
    const whiteRadius = 1.34 + surfaceShare * (0.26 + rate * 0.095);
    const mixRadius = 3.7 + plunge * 2.7 + rate * 0.105;
    const fan = ramp(directionStrength, 0.06, 0.52) * surfaceShare;
    const jetStrength = 0.12 + rate * 0.19;
    this.bulkMilk = Math.min(135, this.bulkMilk + amount * (0.28 + 0.72 * plunge));
    const u = this.velocityX[0];
    const v = this.velocityZ[0];
    const crema = this.crema[0];
    const mix = this.mix[0];
    const bulge = this.bulge[0];
    const thread = this.thread[0];

    for (let row = Math.max(1, Math.floor(gz - 22)); row <= Math.min(LAST - 1, gz + 22); row++) {
      for (let col = Math.max(1, Math.floor(gx - 22)); col <= Math.min(LAST - 1, gx + 22); col++) {
        const i = row * SIZE + col;
        if (!this.mask[i]) continue;
        const dx = col - gx;
        const dz = row - gz;
        const distance = dx * dx + dz * dz;
        const cutAlong = dx * strokeDirX + dz * strokeDirZ;
        const cutAcross = -dx * strokeDirZ + dz * strokeDirX;
        const endDistance = cutAlong - clamp(cutAlong, -strokeCells, 0);
        const sweepDistance = travel > 0.03 ? endDistance ** 2 + cutAcross ** 2 : distance;
        const contact = Math.exp(-sweepDistance / (whiteRadius ** 2))
          * whiteRadius / (whiteRadius + 0.56 * strokeCells);
        const mixing = Math.exp(-distance / (mixRadius ** 2));
        const outward = Math.exp(-distance / (50 + rate * 4.5));
        const along = dx * dirX + dz * dirZ;
        const across = -dx * dirZ + dz * dirX;

        // Paired recirculating lobes carry the earlier foam around the jet.
        // The radial core handles stationary pours; the fan is driven by motion.
        const alongFromPair = along - 4.0;
        const left = across + 5.3;
        const right = across - 5.3;
        const lobeL = Math.exp(-(alongFromPair ** 2 + left ** 2) / 106);
        const lobeR = Math.exp(-(alongFromPair ** 2 + right ** 2) / 106);
        const fanAlong = (left * lobeL - right * lobeR) * 0.18;
        const fanCross = alongFromPair * (lobeR - lobeL) * 0.18;
        const swept = (surfaceShare * 0.95 + 0.58) * outward;
        const crossX = -dirZ;
        const crossZ = dirX;
        const impulse = jetStrength * dt;
        u[i] += impulse * (dx * swept * 0.17 + fan * (dirX * fanAlong + crossX * fanCross) * 2.7);
        v[i] += impulse * (dz * swept * 0.17 + fan * (dirZ * fanAlong + crossZ * fanCross) * 2.7);

        const seam = Math.exp(-(endDistance ** 2 + cutAcross ** 2) / 1.15);
        const wake = Math.exp(-(endDistance ** 2 / 25 + cutAcross ** 2 / 20));
        const pull = drawCut * jetStrength * dt * wake;
        u[i] += pull * (strokeDirX * 1.0 + strokeDirZ * cutAcross * 0.32);
        v[i] += pull * (strokeDirZ * 1.0 - strokeDirX * cutAcross * 0.32);

        mix[i] += (1 - mix[i]) * amount * mixing * (0.15 + plunge * 0.23);
        crema[i] *= Math.exp(-amount * (mixing * (0.055 + 0.16 * plunge) + seam * drawCut * 0.24));
        const scouring = (0.58 * plunge + 2.8 * drawCut) * Math.exp(-distance / 5.1);
        foam[i] = clamp(foam[i] + amount * (surfaceShare * contact * 0.95 - foam[i] * scouring), 0, 1.25);
        thread[i] = clamp(thread[i] + amount * drawCut * seam * 2.4, 0, 1.10);
        bulge[i] = clamp(bulge[i] + amount * (0.70 * contact - 0.13 * mixing), -0.6, 0.9);
      }
    }
  }

  advect(dt) {
    const [u, nextU] = this.velocityX;
    const [v, nextV] = this.velocityZ;
    const [foam, nextFoam] = this.foam;
    const [mix, nextMix] = this.mix;
    const [thread, nextThread] = this.thread;
    const [crema, nextCrema] = this.crema;
    const [wave, nextWave] = this.bulge;
    const friction = Math.exp(-3.2 * dt);
    const waveFade = Math.exp(-7.1 * dt);
    const mixFade = Math.exp(-0.35 * dt);
    const foamFade = Math.exp(-0.014 * dt);
    const threadFade = Math.exp(-0.048 * dt);
    for (const i of this.indices) {
      const col = i % SIZE;
      const row = (i / SIZE) | 0;
      const nx = col - CENTER;
      const nz = row - CENTER;
      const edge = (nx * nx + nz * nz) / (WALL * WALL);
      let dx = u[i];
      let dz = v[i];
      if (edge > 0.79) {
        const outwards = Math.max(0, (dx * nx + dz * nz) / (nx * nx + nz * nz));
        const boundary = ramp(edge, 0.79, 1);
        dx -= outwards * nx * boundary;
        dz -= outwards * nz * boundary;
      }
      const fromX = clamp(col - dx * dt * WALL, 1, LAST - 1);
      const fromZ = clamp(row - dz * dt * WALL, 1, LAST - 1);
      const inside = this.mask[(Math.round(fromZ) * SIZE + Math.round(fromX))];
      // At the ceramic wall, keep material inside the liquid domain.
      const x = inside ? fromX : col;
      const z = inside ? fromZ : row;
      nextU[i] = clamp(sample(u, x, z) * friction, -2.6, 2.6);
      nextV[i] = clamp(sample(v, x, z) * friction, -2.6, 2.6);
      nextCrema[i] = sample(crema, x, z);
      // Light entrainment: the thread moves with the wake, without diffusing
      // at the same rate as the looser surface foam.
      const threadX = clamp(col + (x - col) * 0.36, 1, LAST - 1);
      const threadZ = clamp(row + (z - row) * 0.36, 1, LAST - 1);
      nextThread[i] = threadFade * sample(thread, threadX, threadZ);
      nextMix[i] = sample(mix, x, z) * mixFade;
      nextWave[i] = waveFade * (sample(wave, x, z) * 0.80
        + (wave[i - 1] + wave[i + 1] + wave[i - SIZE] + wave[i + SIZE]) * 0.05);
      // Record the source neighborhood for the limited MacCormack correction.
      const grid = (z | 0) * SIZE + (x | 0);
      const a = foam[grid];
      const b = foam[grid + 1];
      const c = foam[grid + SIZE];
      const d = foam[grid + SIZE + 1];
      this.foamMin[i] = Math.min(a, b, c, d);
      this.foamMax[i] = Math.max(a, b, c, d);
      this.cremaLower[i] = Math.min(crema[grid], crema[grid + 1], crema[grid + SIZE], crema[grid + SIZE + 1]);
      this.cremaUpper[i] = Math.max(crema[grid], crema[grid + 1], crema[grid + SIZE], crema[grid + SIZE + 1]);
      nextFoam[i] = sample(foam, x, z);
    }
    for (const i of this.indices) {
      const col = i % SIZE;
      const row = (i / SIZE) | 0;
      const x = clamp(col + nextU[i] * dt * WALL, 1, LAST - 1);
      const z = clamp(row + nextV[i] * dt * WALL, 1, LAST - 1);
      const inCup = this.mask[Math.round(z) * SIZE + Math.round(x)];
      const reverse = inCup ? sample(nextFoam, x, z) : nextFoam[i];
      const cremaBack = inCup ? sample(nextCrema, x, z) : nextCrema[i];
      this.correctedCrema[i] = clamp(nextCrema[i] + 0.31 * (crema[i] - cremaBack),
        this.cremaLower[i], this.cremaUpper[i]);
      this.limitedFoam[i] = clamp(nextFoam[i] + 0.5 * (foam[i] - reverse),
        this.foamMin[i], this.foamMax[i]) * foamFade;
    }
    nextFoam.set(this.limitedFoam);
    for (const i of this.indices) nextCrema[i] = this.correctedCrema[i];
    for (const pair of [this.velocityX, this.velocityZ, this.foam, this.thread, this.mix, this.crema, this.bulge]) {
      const old = pair[0];
      pair[0] = pair[1];
      pair[1] = old;
    }
  }

  step(dt, impact) {
    if (dt <= 0) return;
    if (impact) this.inject(dt, impact);
    else {
      this.dryTime += dt;
      const fade = Math.exp(-10 * dt);
      this.travelX *= fade;
      this.travelZ *= fade;
      this.cutCarry *= Math.exp(-3.5 * dt);
      if (this.dryTime > 0.075) {
        this.lastImpact = null;
        this.filteredRate = 0;
      }
    }
    this.accumulator += dt;
    while (this.accumulator >= 1 / 60) {
      this.advect(1 / 60);
      this.accumulator -= 1 / 60;
    }
    this.timeUntilDraw -= dt;
    if (this.timeUntilDraw > 0) return;
    this.timeUntilDraw = 1 / 29;
    this.render();
  }

  render() {
    const data = this.pixels.data;
    const side = this.rasterSide;
    const bulk = 1 - Math.exp(-this.bulkMilk / 40);
    const foam = this.foam[0];
    const thread = this.thread[0];
    const mix = this.mix[0];
    const crema = this.crema[0];
    const wave = this.bulge[0];
    for (let py = 0; py < side; py++) {
      const y = 1 + py / (side - 1) * (LAST - 2);
      for (let px = 0; px < side; px++) {
        const x = 1 + px / (side - 1) * (LAST - 2);
        const i = py * side + px;
        const texel = i * 4;
        const nx = (px * 2 / (side - 1) - 1);
        const nz = (py * 2 / (side - 1) - 1);
        const edge = ramp(nx * nx + nz * nz, 0.85, 1.01);
        const body = sample(mix, x, y);
        const pigment = sample(crema, x, y);
        const film = sample(foam, x, y);
        const bodyWhite = (1 - Math.exp(-2.65 * film)) * ramp(film, 0.014, 0.23);
        const stemWhite = ramp(sample(thread, x, y), 0.014, 0.43);
        const white = bodyWhite + (1 - bodyWhite) * stemWhite * 0.96;
        const fold = sample(foam, x + 0.5, y) - sample(foam, x, y + 0.5);
        const bump = sample(wave, x + 0.45, y) - sample(wave, x, y + 0.45);
        const caramel = clamp(0.08 + pigment * 0.46 + body * 0.39 + bulk * 0.25, 0, 1);
        const texture = this.grain[i] * blend(8.0, 4.8, white) + bump * 27 + fold * 24;
        const shade = (1 - 0.24 * edge);
        data[texel] = shade * (blend(55 + 142 * caramel, 249, white) + texture);
        data[texel + 1] = shade * (blend(21 + 103 * caramel, 239, white) + texture);
        data[texel + 2] = shade * (blend(11 + 65 * caramel, 217, white) + texture);
        data[texel + 3] = 255;
      }
    }
    this.context.putImageData(this.pixels, 0, 0);
    this.onChange();
  }
}
