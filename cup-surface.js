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
    this.mix = [buffer(), buffer()];
    this.crema = [buffer(), buffer()];
    this.bulge = [buffer(), buffer()];
    this.basis = buffer();
    this.limitedFoam = buffer();
    this.foamMin = buffer();
    this.foamMax = buffer();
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
    for (const pair of [this.velocityX, this.velocityZ, this.foam, this.mix, this.bulge]) {
      pair[0].fill(0);
      pair[1].fill(0);
    }
    this.crema[0].set(this.basis);
    this.crema[1].set(this.basis);
    this.bulkMilk = 0;
    this.timeUntilDraw = 0;
    this.accumulator = 0;
    this.lastImpact = null;
    this.kickX = 0.55;
    this.kickZ = 0;
    this.render();
  }

  inject(dt, { x, z, rate, height, speed, streamX, streamZ }) {
    const gx = CENTER + x * WALL;
    const gz = CENTER + z * WALL;
    const old = this.lastImpact;
    this.lastImpact = { x, z };
    const strokeX = old ? (x - old.x) / dt : 0;
    const strokeZ = old ? (z - old.z) / dt : 0;
    const travel = Math.hypot(strokeX, strokeZ);
    const biasX = streamX * 2 + clamp(strokeX, -3, 3) * 0.3;
    const biasZ = streamZ * 2 + clamp(strokeZ, -3, 3) * 0.3;
    this.kickX = blend(this.kickX, biasX, 0.19);
    this.kickZ = blend(this.kickZ, biasZ, 0.19);
    const dirX = this.kickX;
    const dirZ = this.kickZ;
    const amount = rate * dt;

    // A fast impact entrains the white foam. A near-surface pour fans it out.
    const lift = ramp(height, 0.6, 4.6 + rate * 0.12);
    const plunge = clamp(lift * 0.89 + ramp(speed, 0.65, 1.6) * 0.11, 0, 1);
    const surfaceShare = (1 - plunge) ** 2.4;
    const finish = ramp(travel, 0.7, 2.7) * (1 - ramp(height, 8.0, 11))
      * ramp(height, 2.8, 4.2) * 0.075;
    const whiten = surfaceShare + finish;
    const whiteRadius = blend(1.25, 2.35 + rate * 0.085, surfaceShare);
    const mixRadius = 4.0 + plunge * 3.2 + rate * 0.13;
    const jetStrength = 0.22 + rate * 0.23;
    this.bulkMilk = Math.min(135, this.bulkMilk + amount * (0.30 + 0.70 * plunge));
    const u = this.velocityX[0];
    const v = this.velocityZ[0];
    const foam = this.foam[0];
    const crema = this.crema[0];
    const mix = this.mix[0];
    const bulge = this.bulge[0];

    for (let row = Math.max(1, Math.floor(gz - 19)); row <= Math.min(LAST - 1, gz + 19); row++) {
      for (let col = Math.max(1, Math.floor(gx - 19)); col <= Math.min(LAST - 1, gx + 19); col++) {
        const i = row * SIZE + col;
        if (!this.mask[i]) continue;
        const dx = col - gx;
        const dz = row - gz;
        const distance = dx * dx + dz * dz;
        const contact = Math.exp(-distance / (whiteRadius ** 2));
        const mixing = Math.exp(-distance / (mixRadius ** 2));
        const force = Math.exp(-distance / (130 + 90 * plunge));
        const side = clamp((dx * dirZ - dz * dirX) * 0.12, -1, 1);
        const curl = 0.26 * side + 0.064 * Math.sin(gx * 0.26 + gz * 0.16);
        const spread = 0.72 + 0.60 * surfaceShare;
        u[i] += jetStrength * dt * force * ((dx * spread + dz * curl) * 0.16 + dirX * 1.15);
        v[i] += jetStrength * dt * force * ((dz * spread - dx * curl) * 0.16 + dirZ * 1.15);
        mix[i] += (1 - mix[i]) * amount * mixing * (0.12 + plunge * 0.26);
        crema[i] *= Math.exp(-amount * mixing * (0.055 + 0.22 * plunge));
        const scouring = plunge * (2.2 + 4.1 * ramp(travel, 0.3, 2.4)) * Math.exp(-distance / 6.8);
        foam[i] = clamp(foam[i] + amount * (whiten * contact * 0.98 - foam[i] * scouring), 0, 1.6);
        bulge[i] = clamp(bulge[i] + amount * (0.8 * contact - 0.16 * mixing), -0.6, 0.9);
      }
    }
  }

  advect(dt) {
    const [u, nextU] = this.velocityX;
    const [v, nextV] = this.velocityZ;
    const [foam, nextFoam] = this.foam;
    const [mix, nextMix] = this.mix;
    const [crema, nextCrema] = this.crema;
    const [wave, nextWave] = this.bulge;
    const friction = Math.exp(-2.5 * dt);
    const waveFade = Math.exp(-7.1 * dt);
    const mixFade = Math.exp(-0.35 * dt);
    const foamFade = Math.exp(-0.025 * dt);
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
      nextFoam[i] = sample(foam, x, z);
    }
    for (const i of this.indices) {
      const col = i % SIZE;
      const row = (i / SIZE) | 0;
      const x = clamp(col + nextU[i] * dt * WALL, 1, LAST - 1);
      const z = clamp(row + nextV[i] * dt * WALL, 1, LAST - 1);
      const inCup = this.mask[Math.round(z) * SIZE + Math.round(x)];
      const reverse = inCup ? sample(nextFoam, x, z) : nextFoam[i];
      this.limitedFoam[i] = clamp(nextFoam[i] + 0.5 * (foam[i] - reverse),
        this.foamMin[i], this.foamMax[i]) * foamFade;
    }
    nextFoam.set(this.limitedFoam);
    for (const pair of [this.velocityX, this.velocityZ, this.foam, this.mix, this.crema, this.bulge]) {
      const old = pair[0];
      pair[0] = pair[1];
      pair[1] = old;
    }
  }

  step(dt, impact) {
    if (dt <= 0) return;
    if (impact) this.inject(dt, impact);
    else this.lastImpact = null;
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
        const white = (1 - Math.exp(-1.85 * film)) * ramp(film, 0.012, 0.19);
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
