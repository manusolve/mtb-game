import * as THREE from 'three';
import { Autopilot } from '../ai/autopilot';
import { GameAudio } from '../audio/audio';
import { Input } from '../input/input';
import { BikeSim, type Controls, neutralControls } from '../physics/bike';
import { BikeModel } from '../render/bikeModel';
import { Dust } from '../render/particles';
import { Post } from '../render/post';
import { Scenery } from '../render/scenery';
import { Sky } from '../render/sky';
import { TerrainMeshes } from '../render/terrain';
import { Vegetation, windTime } from '../render/vegetation';
import { type LevelRecord, Ui, loadRecord, saveRecord } from '../ui/ui';
import { LEVELS } from '../world/levels';
import { World } from '../world/world';

const DT = 1 / 240;
const MAX_FRAME = 1 / 20;
/** Half-width of the area covered by the shadow map (m). */
const SHADOW = 58;

type State = 'loading' | 'menu' | 'countdown' | 'riding' | 'finished';

interface LevelVisual {
  world: World;
  group: THREE.Group;
  sky: Sky;
  plants: Vegetation;
  scenery: Scenery;
  dustColor: THREE.Color;
}

const nextFrame = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => r()));

export class Game {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(62, 1, 0.25, 6000);
  private sun = new THREE.DirectionalLight(0xffffff, 3);
  private post: Post;
  private exposure = 1;
  private blurSpeed = 0;
  /** 0 (fastest) .. 3 (full quality); lowered automatically when frames run long. */
  private quality = 3;
  private slowTime = 0;
  private fixedQuality = new URLSearchParams(location.search).has('debug');
  private skipDraw = false;
  private frameAvg = 1 / 60;
  private sunDir = new THREE.Vector3(0.4, 0.8, 0.3);
  private visuals: LevelVisual[] = [];
  private active = -1;
  private input = new Input();
  private audio = new GameAudio();
  private ui = new Ui(LEVELS);
  private sim: BikeSim;
  private model = new BikeModel();
  private dust = new Dust();
  private state: State = 'loading';
  private paused = false;
  private acc = 0;
  private last = 0;
  // Run state.
  private time = 0;
  private countdown = 0;
  private countdownShown = '';
  private crashes = 0;
  private topSpeed = 0;
  private progress = 0;
  private nextCp = 0;
  private splits: number[] = [];
  private record: LevelRecord | null = null;
  private crashTimer = 0;
  private offTimer = 0;
  private finishTimer = 0;
  private loc = { s: 0, t: 0, d: 0 };
  private pt = { x: 0, y: 0, z: 0, tx: 0, tz: 0 };
  private controls: Controls = neutralControls();
  private autopilot: Autopilot | null = null;
  private demo = false;
  // Render interpolation.
  private prevPos = new THREE.Vector3();
  private currPos = new THREE.Vector3();
  private prevQ = new THREE.Quaternion();
  private currQ = new THREE.Quaternion();
  private renderPos = new THREE.Vector3();
  private renderQ = new THREE.Quaternion();
  // Camera rig.
  private firstPerson = false;
  private camPos = new THREE.Vector3();
  private camLook = new THREE.Vector3();
  private camDir = new THREE.Vector3(0, 0, 1);
  private camSnap = true;
  private menuS = 0;
  private shake = 0;
  private v1 = new THREE.Vector3();
  private v2 = new THREE.Vector3();
  private v3 = new THREE.Vector3();

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.post = new Post(this.renderer);

    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(4096, 4096);
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -SHADOW;
    sc.right = sc.top = SHADOW;
    sc.near = 1;
    sc.far = 320;
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.04;
    this.sun.shadow.radius = 2;
    this.scene.add(this.sun, this.sun.target);
    this.scene.add(this.model.bike, this.model.rider, this.dust.points);

    // Placeholder terrain until a level is loaded.
    this.sim = new BikeSim({
      heightAt: () => 0,
      normalAt: (_x, _z, o) => {
        o.x = 0;
        o.y = 1;
        o.z = 0;
      },
      surfaceAt: () => ({ kind: 'hardpack', mu: 0.9, rr: 0.014 }),
    });

    window.addEventListener('resize', () => this.resize());
    this.resize();
    const wake = (): void => this.audio.start();
    window.addEventListener('keydown', wake);
    window.addEventListener('pointerdown', wake);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && (this.state === 'riding' || this.state === 'countdown')) this.setPaused(true);
    });

    this.ui.onLevelFocus = (i) => this.setLevel(i);
    this.ui.onLevelStart = (i) => {
      this.audio.start();
      this.startRun(i);
    };
    this.ui.onNavigate = () => this.audio.click();
    this.ui.onAction = (act) => {
      this.audio.click();
      if (act === 'resume') this.setPaused(false);
      else if (act === 'restart') this.startRun(this.active);
      else if (act === 'next') this.startRun((this.active + 1) % LEVELS.length);
      else this.toMenu();
    };
  }

  async init(): Promise<void> {
    for (let i = 0; i < LEVELS.length; i++) {
      this.ui.setLoadingText(`Building ${LEVELS[i].name}`);
      await nextFrame();
      await nextFrame();
      const world = new World(LEVELS[i]);
      const theme = LEVELS[i].theme;
      const group = new THREE.Group();
      const scenery = new Scenery(world);
      group.add(new TerrainMeshes(world.track, theme).group, scenery.group);
      const sky = new Sky(this.renderer, theme);
      const plants = new Vegetation(this.renderer, world);
      group.add(sky.group, plants.group);
      group.visible = false;
      this.scene.add(group);
      this.visuals.push({ world, group, sky, plants, scenery, dustColor: new THREE.Color(theme.dust) });
    }
    this.ui.buildMenu(
      this.visuals.map((v) => ({ length: v.world.track.length, drop: v.world.track.elevAt(0) - v.world.track.elevAt(v.world.track.length) })),
    );
    const params = new URLSearchParams(location.search);
    this.demo = params.has('demo');
    this.toMenu();
    if (params.has('level')) this.startRun(Math.max(0, Math.min(LEVELS.length - 1, Number(params.get('level')) || 0)));
    this.last = performance.now();
    if (!this.fixedQuality) this.renderer.setAnimationLoop((t) => this.frame(t));
  }

  /** Test hook (?debug): step simulated time without drawing, then draw one frame. */
  debugAdvance(seconds: number): { triangles: number; calls: number; s: number } {
    this.skipDraw = true;
    let now = this.last;
    for (let t = 0; t < seconds; t += 1 / 60) this.frame((now += 1000 / 60));
    this.skipDraw = false;
    this.renderer.info.autoReset = false;
    this.renderer.info.reset();
    this.frame(now + 1000 / 60);
    const r = this.renderer.info.render;
    return { triangles: r.triangles, calls: r.calls, s: this.progress };
  }

  private resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const cap = [0.6, 0.8, 1, 1.5][this.quality];
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, cap));
    this.renderer.setSize(w, h, false);
    const px = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.post.resize(px.x, px.y);
    this.post.bloom = this.quality > 0;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.dust.setViewportHeight(h);
  }

  private setLevel(i: number): void {
    if (i === this.active || !this.visuals[i]) return;
    if (this.active >= 0) this.visuals[this.active].group.visible = false;
    this.active = i;
    const v = this.visuals[i];
    v.group.visible = true;
    const th = v.world.level.theme;
    this.scene.fog = new THREE.FogExp2(th.fog, th.haze);
    this.scene.environment = v.sky.environment;
    this.scene.environmentIntensity = th.ambient;
    this.exposure = th.exposure;
    this.sun.color.set(th.sunColor);
    this.sun.intensity = th.sunIntensity;
    this.sunDir.set(...th.sunDir).normalize();
    this.sim.setTerrain(v.world);
    this.menuS = 0;
    this.camSnap = true;
  }

  private get world(): World {
    return this.visuals[this.active].world;
  }

  private toMenu(): void {
    this.state = 'menu';
    this.blurSpeed = 0;
    this.paused = false;
    this.model.bike.visible = this.model.rider.visible = false;
    this.dust.clear();
    this.input.clearActions();
    this.setLevel(Math.max(0, this.active));
    this.ui.showMenu(this.active);
    this.camSnap = true;
  }

  private placeAt(s: number, speed: number): void {
    const track = this.world.track;
    track.pointAt(s, this.pt);
    this.sim.reset(this.pt.x, this.pt.z, this.pt.tx, this.pt.tz, speed);
    this.sim.toWorld(0, 0, 0, this.currPos);
    this.currQ.set(this.sim.qx, this.sim.qy, this.sim.qz, this.sim.qw);
    this.prevPos.copy(this.currPos);
    this.prevQ.copy(this.currQ);
    this.progress = s;
    this.acc = 0;
    this.camSnap = true;
  }

  private startRun(i: number): void {
    this.setLevel(i);
    const track = this.world.track;
    this.record = loadRecord(LEVELS[i].id);
    this.model.bike.visible = this.model.rider.visible = true;
    this.model.setFirstPerson(this.firstPerson);
    this.placeAt(0, 0);
    this.state = 'countdown';
    this.paused = false;
    this.countdown = 3.3;
    this.countdownShown = '';
    this.time = 0;
    this.crashes = 0;
    this.topSpeed = 0;
    this.nextCp = 0;
    this.splits = [];
    this.crashTimer = 0;
    this.offTimer = 0;
    this.dust.clear();
    this.input.clearActions();
    this.autopilot = this.demo ? new Autopilot(track, i === 0 ? 11 : 9) : null;
    this.ui.showRide(LEVELS[i]);
  }

  private setPaused(p: boolean): void {
    if (this.state !== 'riding' && this.state !== 'countdown') return;
    this.paused = p;
    if (p) this.ui.showPause();
    else this.ui.hideOverlays();
    this.input.clearActions();
  }

  private respawn(): void {
    const track = this.world.track;
    const cp = this.nextCp > 0 ? track.checkpoints[this.nextCp - 1] : 0;
    this.placeAt(cp + (this.nextCp > 0 ? 2 : 0), this.nextCp > 0 ? 4 : 0);
    this.crashTimer = 0;
    this.offTimer = 0;
    if (this.autopilot) this.autopilot.s = this.progress;
  }

  private frame(now: number): void {
    const dt = Math.min(MAX_FRAME, (now - this.last) / 1000);
    this.last = now;
    this.input.update(dt);
    if (this.input.take('mute')) this.audio.toggleMute();

    if (this.state === 'menu') {
      this.ui.navigate(this.input);
      this.updateMenuCamera(dt);
    } else if (this.state !== 'loading') {
      this.updateRide(dt);
    }
    windTime.value += dt;
    if (this.active >= 0) {
      const v = this.visuals[this.active];
      v.sky.update(this.camera);
      const detail = [0.45, 0.65, 0.85, 1][this.quality];
      v.plants.update(this.camera.position, detail);
      v.scenery.update(this.camera.position, detail);
    }
    if (!this.skipDraw) this.post.render(this.scene, this.camera, this.exposure, this.blurSpeed, windTime.value);
    this.adaptQuality(dt);
  }

  /** Step the quality down if the machine can't hold a playable frame rate. */
  private adaptQuality(dt: number): void {
    if (this.fixedQuality || this.state === 'loading') return;
    this.frameAvg += (dt - this.frameAvg) * 0.05;
    this.slowTime = this.frameAvg > 1 / 45 ? this.slowTime + dt : 0;
    if (this.slowTime > 1.5 && this.quality > 0) {
      this.quality--;
      this.slowTime = 0;
      this.frameAvg = 1 / 60;
      if (this.quality === 1) {
        this.sun.shadow.mapSize.set(2048, 2048);
        this.sun.shadow.map?.dispose();
        this.sun.shadow.map = null;
      }
      this.resize();
    }
  }

  private updateRide(dt: number): void {
    const input = this.input;
    if (input.take('pause')) {
      if (this.state === 'finished') this.toMenu();
      else this.setPaused(!this.paused);
      if (this.state === 'menu') return;
    }
    if (this.paused || this.state === 'finished') {
      this.ui.navigate(input);
      if (this.state === 'menu' || this.state === 'countdown') return;
    }
    if (this.paused) {
      if (input.take('back')) this.setPaused(false);
      this.audio.update(this.sim, false);
      return;
    }
    if (this.state !== 'finished') {
      if (input.take('restart')) {
        this.startRun(this.active);
        return;
      }
      if (input.take('camera')) {
        this.firstPerson = !this.firstPerson;
        this.model.setFirstPerson(this.firstPerson);
        this.camSnap = true;
      }
    }

    const sim = this.sim;
    const c = this.controls;
    if (this.state === 'countdown') {
      this.countdown -= dt;
      const label = this.countdown > 0.3 ? String(Math.ceil(this.countdown - 0.3)) : 'Go';
      if (label !== this.countdownShown) {
        this.countdownShown = label;
        this.ui.countdown(label);
        this.audio.beep(label === 'Go');
      }
      Object.assign(c, neutralControls(), { brakeFront: 1, brakeRear: 1 });
      if (this.countdown <= 0.3) {
        this.state = 'riding';
        input.clearActions();
      }
    } else if (this.state === 'riding') {
      if (this.countdownShown && (this.countdown -= dt) < -0.6) {
        this.countdownShown = '';
        this.ui.countdown(null);
      }
      if (input.take('reset') && this.time > 0.5) this.respawn();
      Object.assign(c, this.autopilot ? this.autopilot.update(sim) : input.controls);
      this.time += dt;
    } else {
      // Finished: roll out and stop.
      Object.assign(c, neutralControls(), { brakeFront: 0.5, brakeRear: 0.6 });
      this.finishTimer += dt;
    }

    // Fixed-step simulation.
    this.acc += dt;
    while (this.acc >= DT) {
      this.prevPos.copy(this.currPos);
      this.prevQ.copy(this.currQ);
      sim.step(DT, c);
      sim.toWorld(0, 0, 0, this.currPos);
      this.currQ.set(sim.qx, sim.qy, sim.qz, sim.qw);
      this.acc -= DT;
    }
    const alpha = this.acc / DT;
    this.renderPos.lerpVectors(this.prevPos, this.currPos, alpha);
    this.renderQ.slerpQuaternions(this.prevQ, this.currQ, alpha);

    this.handleEvents();
    this.trackProgress(dt);
    this.emitDust(dt);
    this.dust.update(dt);
    this.model.update(sim, this.renderPos, this.renderQ, dt);
    this.blurSpeed += ((sim.crashed ? 0 : Math.max(0, Math.min(1, (sim.speed - 6) / 12))) - this.blurSpeed) * Math.min(1, dt * 4);
    this.updateChaseCamera(dt);
    this.audio.update(sim, true);
    this.topSpeed = Math.max(this.topSpeed, sim.crashed ? 0 : sim.speed);
    this.ui.hud(dt, this.time, sim.speed);
  }

  private handleEvents(): void {
    const sim = this.sim;
    for (const e of sim.events) {
      if (e.type === 'land') {
        this.audio.land(e.impact);
        this.input.rumble(0.25 + e.impact / 8, 160);
        this.shake = Math.min(1, e.impact / 7);
        this.burst(sim.rear.cx, sim.rear.cy, sim.rear.cz, Math.round(10 + e.impact * 6), 1.2 + e.impact * 0.3);
        if (this.state === 'riding' && e.airTime > 0.75) {
          const whip = e.whip > 0.45 ? `Whip ${Math.round((e.whip * 180) / Math.PI)}°` : '';
          this.ui.toast(whip || `${e.distance.toFixed(1)} m`, whip ? `${e.distance.toFixed(1)} m, ${e.airTime.toFixed(2)} s` : `${e.airTime.toFixed(2)} s in the air`);
        }
      } else if (e.type === 'crash') {
        this.audio.crash();
        this.input.rumble(1, 400);
        this.shake = 1;
        this.crashTimer = 2.3;
        if (this.state === 'riding') {
          this.crashes++;
          const why = { fall: 'Went down', impact: 'Landed too hard', tree: 'Hit a tree', out: 'Off the trail' }[e.reason];
          this.ui.toast(why, 'Back to the last split', 2);
        }
      }
    }
    sim.events.length = 0;
  }

  private trackProgress(dt: number): void {
    const sim = this.sim;
    const track = this.world.track;
    const located = track.locate(sim.px, sim.pz, this.loc);
    if (located && Math.abs(this.loc.s - this.progress) < 40) this.progress = this.loc.s;

    if (sim.crashed) {
      this.crashTimer -= dt;
      if (this.crashTimer <= 0 && this.state !== 'finished') this.respawn();
      return;
    }
    if (this.state !== 'riding') return;

    // Riding off into the woods ends the attempt at this section.
    this.offTimer = located && this.loc.d < 11 ? 0 : this.offTimer + dt;
    if (this.offTimer > 1.2) {
      sim.crash('out');
      return;
    }

    if (this.nextCp < track.checkpoints.length && this.progress >= track.checkpoints[this.nextCp]) {
      this.splits.push(this.time);
      const ref = this.record?.splits[this.nextCp];
      this.ui.split(this.time, ref);
      this.audio.chime(ref === undefined || this.time <= ref);
      this.nextCp++;
    }
    if (this.progress >= track.length) this.finish();
  }

  private finish(): void {
    const level = LEVELS[this.active];
    this.state = 'finished';
    this.finishTimer = 0;
    this.splits.push(this.time);
    const prev = this.record;
    const isBest = !prev || this.time < prev.best;
    this.audio.chime(isBest);
    this.ui.showFinish({
      level,
      time: this.time,
      previousBest: prev ? prev.best : null,
      crashes: this.crashes,
      topSpeed: this.topSpeed,
      splits: this.splits,
      bestSplits: prev ? prev.splits : [],
      hasNext: this.active < LEVELS.length - 1,
    });
    if (isBest && !this.demo) saveRecord(level.id, { best: this.time, splits: [...this.splits] });
    this.input.clearActions();
  }

  private burst(x: number, y: number, z: number, n: number, power: number): void {
    const col = this.visuals[this.active].dustColor;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = power * (0.3 + Math.random());
      this.dust.emit(x, y + 0.05, z, Math.cos(a) * r, 0.4 + Math.random() * power * 0.6, Math.sin(a) * r, col, 0.07 + Math.random() * 0.1, 0.4 + Math.random() * 0.5);
    }
  }

  private emitDust(dt: number): void {
    const sim = this.sim;
    if (sim.crashed) return;
    const col = this.visuals[this.active].dustColor;
    for (const w of [sim.rear, sim.front]) {
      if (!w.grounded) continue;
      const loose = w.surface?.kind === 'loose' || w.surface?.kind === 'offtrack' ? 1 : 0.45;
      let rate = w.slide * 34 * loose;
      // Roost off the rear tyre under power, and a little haze at speed on loose ground.
      if (!w.front) rate += (this.controls.pedal > 0.3 ? 10 : 0) * loose + (loose > 0.5 ? sim.speed * 1.6 : 0);
      const n = rate * dt;
      const count = Math.floor(n) + (Math.random() < n % 1 ? 1 : 0);
      for (let i = 0; i < count; i++) {
        const j = (): number => (Math.random() - 0.5) * 1.6;
        this.dust.emit(w.cx + j() * 0.1, w.cy + 0.04, w.cz + j() * 0.1, -sim.vx * 0.25 + j(), 0.6 + Math.random() * 1.3, -sim.vz * 0.25 + j(), col, 0.045 + Math.random() * 0.075, 0.4 + Math.random() * 0.5);
      }
    }
  }

  private updateChaseCamera(dt: number): void {
    const sim = this.sim;
    const cam = this.camera;
    const world = this.world;
    const focus = this.v1;
    if (sim.crashed) focus.set(sim.ragdoll.x, sim.ragdoll.y, sim.ragdoll.z);
    else focus.copy(this.renderPos).addScaledVector(this.v2.set(0, 1, 0), 0.75);

    // Heading: follow the direction of travel so whips and slides read on screen.
    const want = this.v2;
    const vh = Math.hypot(sim.vx, sim.vz);
    const f = sim.forward;
    if (vh > 2.5 && !sim.crashed) want.set(sim.vx / vh, 0, sim.vz / vh);
    else want.set(f.x, 0, f.z).normalize();
    if (!sim.crashed) {
      if (this.camSnap) this.camDir.copy(want);
      else this.camDir.lerp(want, 1 - Math.exp(-dt * 5)).normalize();
    }
    this.shake = Math.max(0, this.shake - dt * 3.5);
    const rough = sim.crashed ? 0 : Math.min(1, sim.speed / 16) * 0.012;
    const sh = this.shake * 0.09 + rough;

    if (this.firstPerson && !sim.crashed) {
      const head = this.model.headWorld(this.v3);
      cam.position.copy(head).addScaledVector(this.camDir, 0.12);
      cam.position.y += 0.08;
      const pitch = Math.atan2(sim.vy, Math.max(vh, 2)) * 0.6;
      this.camLook.copy(cam.position).addScaledVector(this.camDir, 10);
      this.camLook.y += 10 * Math.tan(pitch) - 1.2;
      cam.up.set(0, 1, 0).applyAxisAngle(this.camDir, -sim.leanAngle * 0.55);
      cam.lookAt(this.camLook);
      cam.fov += (78 + Math.min(14, sim.speed * 0.8) - cam.fov) * Math.min(1, dt * 4);
    } else {
      const dist = 3.7 + Math.min(1.3, sim.speed * 0.07);
      const target = this.v3.copy(focus).addScaledVector(this.camDir, -dist);
      target.y += 1.15;
      const ground = world.heightAt(target.x, target.z) + 0.75;
      if (target.y < ground) target.y = ground;
      if (this.camSnap) this.camPos.copy(target);
      else {
        const k = 1 - Math.exp(-dt * (sim.crashed ? 1.5 : 7));
        this.camPos.lerp(target, k);
        const g2 = world.heightAt(this.camPos.x, this.camPos.z) + 0.6;
        if (this.camPos.y < g2) this.camPos.y = g2;
      }
      const look = this.v2.copy(focus).addScaledVector(this.camDir, sim.crashed ? 0 : 2.6);
      if (this.camSnap) this.camLook.copy(look);
      else this.camLook.lerp(look, 1 - Math.exp(-dt * 12));
      cam.position.copy(this.camPos);
      cam.position.x += (Math.random() - 0.5) * sh;
      cam.position.y += (Math.random() - 0.5) * sh;
      cam.up.set(0, 1, 0).applyAxisAngle(this.camDir, -sim.leanAngle * 0.12);
      cam.lookAt(this.camLook);
      cam.fov += (60 + Math.min(20, sim.speed * 1.1) - cam.fov) * Math.min(1, dt * 3);
    }
    cam.updateProjectionMatrix();
    this.camSnap = false;
    this.placeSun(focus);
  }

  private updateMenuCamera(dt: number): void {
    if (this.active < 0) return;
    const track = this.world.track;
    this.menuS += dt * 7;
    if (this.menuS > track.length - 40) this.menuS = 0;
    const p = this.pt;
    track.pointAt(this.menuS, p);
    const side = 3.5 * Math.sin(this.menuS * 0.03);
    const target = this.v1.set(p.x + p.tz * side, 0, p.z - p.tx * side);
    target.y = Math.max(p.y, this.world.heightAt(target.x, target.z)) + 4.2;
    track.pointAt(this.menuS + 22, p);
    const look = this.v2.set(p.x, p.y + 0.8, p.z);
    if (this.camSnap) {
      this.camPos.copy(target);
      this.camLook.copy(look);
      this.camSnap = false;
    } else {
      this.camPos.lerp(target, 1 - Math.exp(-dt * 2.5));
      this.camLook.lerp(look, 1 - Math.exp(-dt * 2.5));
    }
    const cam = this.camera;
    cam.position.copy(this.camPos);
    cam.up.set(0, 1, 0);
    cam.lookAt(this.camLook);
    cam.fov = 58;
    cam.updateProjectionMatrix();
    this.placeSun(this.camLook);
    this.audio.update(this.sim, false);
  }

  private placeSun(focus: THREE.Vector3): void {
    // Snap the shadow frustum to whole texels' worth of movement to stop shadow edges crawling.
    const step = (2 * SHADOW) / this.sun.shadow.mapSize.x;
    const x = Math.round(focus.x / step) * step;
    const y = Math.round(focus.y / step) * step;
    const z = Math.round(focus.z / step) * step;
    this.sun.target.position.set(x, y, z);
    this.sun.position.set(x, y, z).addScaledVector(this.sunDir, 150);
  }
}
