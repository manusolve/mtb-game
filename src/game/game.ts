import * as THREE from 'three';
import { Autopilot } from '../ai/autopilot';
import { GameAudio } from '../audio/audio';
import { Input } from '../input/input';
import { BikeSim, type Controls, neutralControls } from '../physics/bike';
import { injuries } from '../physics/injury';
import { J, JOINTS, sprintRock } from '../physics/pose';
import { BikeModel } from '../render/bikeModel';
import { Garage } from '../render/garage';
import { RiderModel } from '../render/riderModel';
import { Dust } from '../render/particles';
import { Post } from '../render/post';
import { Scenery } from '../render/scenery';
import { Sky } from '../render/sky';
import { TerrainMeshes } from '../render/terrain';
import { buildTruck } from '../render/truck';
import { Vegetation, windTime } from '../render/vegetation';
import { GaragePanel } from '../ui/garagePanel';
import { type LevelRecord, formatTime, loadBikeId, loadBuild, loadRecord, saveRecord } from '../ui/records';
import { Ui } from '../ui/ui';
import type { Centre } from '../world/centre';
import { LEVELS, WORLDS } from '../world/levels';
import { World } from '../world/world';
import { feet, loadSettings, saveSettings, VIEWS } from '../ui/settings';
import { pumpHelp, steerHelp } from './assists';
import { CrashCam } from './crashCam';
import { type RunEvent, TrailRun } from './trailRun';
import { Recorder } from './replay';

const DT = 1 / 240;
const MAX_FRAME = 1 / 20;
/** Half-width of the area covered by the shadow map (m). */
const SHADOW = 58;

type State = 'loading' | 'menu' | 'countdown' | 'riding' | 'finished' | 'uplift' | 'replay';

const REPLAY_VIEWS = ['Chase', 'Side', 'Trackside', 'Orbit'] as const;
const WHY = { fall: 'Went down', impact: 'Landed too hard', otb: 'Over the bars', sideways: 'Landed sideways', tree: 'Hit a tree', rock: 'Hit a rock', post: 'Hit a post', truck: 'Hit the truck', out: 'Off the trail' };
/** How fast the truck climbs the road (m/s). */
const TRUCK_SPEED = 28;

interface LevelVisual {
  world: World;
  group: THREE.Group;
  sky: Sky;
  plants: Vegetation;
  scenery: Scenery;
  dustColor: THREE.Color;
}

const nextFrame = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => r()));

export class Game {  private renderer: THREE.WebGLRenderer;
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
  private visuals: (LevelVisual | undefined)[] = [];
  private active = -1;
  private input = new Input();
  private audio = new GameAudio();
  private panel = new GaragePanel(loadBuild(loadBikeId()));
  private settings = loadSettings();
  private ui = new Ui(WORLDS, this.panel, this.settings);
  private garage: Garage;
  private inGarage = false;
  private crashCam = new CrashCam();
  private sim: BikeSim;
  private model: BikeModel;
  private rider: RiderModel;
  private crank = Math.PI / 2;
  private lastCrank = 0;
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
  private rockQ = new THREE.Quaternion();
  // Camera rig.
  private camPos = new THREE.Vector3();
  private camLook = new THREE.Vector3();
  private camDir = new THREE.Vector3(0, 0, 1);
  private camSnap = true;
  private menuS = 0;
  private shake = 0;
  private v1 = new THREE.Vector3();
  private v2 = new THREE.Vector3();
  private v3 = new THREE.Vector3();
  // Replay.
  private recorder = new Recorder();
  private ghost!: BikeSim;
  private ghostDoll = Array.from({ length: JOINTS }, () => new THREE.Vector3());
  private replay = { t: 0, playing: true, rate: 1, view: 0, from: 'riding' as 'riding' | 'countdown' | 'finished', crashed: false, angle: 0 };
  private trackside = new THREE.Vector3();
  // Trail centre.
  private run = new TrailRun();
  private waiting = 0;
  private truck = buildTruck();
  private upliftS = 0;
  private damageTime = 0;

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
    this.model = new BikeModel(this.panel.build);
    this.rider = new RiderModel(this.panel.build);
    this.garage = new Garage(this.renderer, this.model);
    this.scene.add(this.model.group, this.rider.group, this.dust.points, this.truck);
    this.truck.visible = false;

    // Placeholder terrain until a level is loaded.
    this.sim = new BikeSim({
      heightAt: () => 0,
      normalAt: (_x, _z, o) => {
        o.x = 0;
        o.y = 1;
        o.z = 0;
      },
      surfaceAt: () => ({ kind: 'hardpack', mu: 0.9, rr: 0.014 }),
    }, this.model.spec);
    this.wireGarage(canvas);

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
      if (this.state === 'loading') return;
      this.audio.start();
      void this.load(i).then(() => this.startRun(i));
    };
    this.ui.onNavigate = () => this.audio.click();
    this.ui.onSettings = () => this.applySettings();
    this.applySettings();
    this.ui.onAction = (act) => {
      this.audio.click();
      if (act === 'resume') this.setPaused(false);
      else if (act === 'restart') this.startRun(this.active);
      else if (act === 'next') void this.load((this.active + 1) % LEVELS.length).then(() => this.startRun((this.active + 1) % LEVELS.length));
      else if (act === 'replay') this.startReplay();
      else this.toMenu();
    };
  }

  async init(): Promise<void> {
    for (let i = 0; i < LEVELS.length; i++) await this.load(i);
    this.ui.buildMenu(
      this.visuals.map((v) => ({ length: v!.world.track.length, drop: v!.world.track.elevAt(0) - v!.world.track.elevAt(v!.world.track.length) })),
    );
    const params = new URLSearchParams(location.search);
    this.demo = params.has('demo');
    this.toMenu();
    if (params.has('level')) {
      const i = Math.max(0, Math.min(WORLDS.length - 1, Number(params.get('level')) || 0));
      await this.load(i);
      this.startRun(i);
    }
    this.last = performance.now();
    if (!this.fixedQuality) this.renderer.setAnimationLoop((t) => this.frame(t));
  }

  /** Build a world the first time it is wanted. The trail centre is big, so it waits until asked for. */
  private async load(i: number): Promise<void> {
    if (this.visuals[i]) return;
    const state = this.state;
    this.state = 'loading';
    this.ui.loading(`Building ${WORLDS[i].name}`);
    await nextFrame();
    await nextFrame();
    const world = new World(WORLDS[i]);
    const theme = WORLDS[i].theme;
    const group = new THREE.Group();
    const scenery = new Scenery(world);
    group.add(new TerrainMeshes(world).group, scenery.group);
    const sky = new Sky(this.renderer, theme);
    const plants = new Vegetation(this.renderer, world);
    group.add(sky.group, plants.group);
    group.visible = false;
    this.scene.add(group);
    this.visuals[i] = { world, group, sky, plants, scenery, dustColor: new THREE.Color(theme.dust) };
    this.state = state;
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
    this.post.useAo = this.quality > 1;
    this.post.useGlow = this.quality > 0;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.garage.inset = w > 960 ? 0.42 : 0.58;
    this.garage.resize(w / h);
    this.dust.setViewportHeight(h);
  }

  private setLevel(i: number): void {
    if (i === this.active || !this.visuals[i]) return;
    if (this.active >= 0) this.visuals[this.active]!.group.visible = false;
    this.active = i;
    const v = this.visuals[i]!;
    v.group.visible = true;
    const th = v.world.level.theme;
    this.post.setTheme(th);
    this.scene.environment = v.sky.environment;
    this.scene.environmentIntensity = th.ambient;
    this.exposure = th.exposure;
    this.sun.color.set(th.sunColor);
    this.sun.intensity = th.sunIntensity;
    this.sunDir.set(...th.sunDir).normalize();
    this.sim.setTerrain(v.world);
    this.camSnap = true;
    this.parkTruck();
  }

  /** At a trail centre the truck is always about: waiting at the bottom unless it is driving. */
  private parkTruck(): void {
    const park = this.centre?.park;
    this.truck.visible = !!park;
    if (!park) return;
    this.truck.position.set(park.x, this.world.heightAt(park.x, park.z), park.z);
    this.truck.rotation.set(0, park.heading, 0, 'YXZ');
  }

  private get world(): World {
    return this.visuals[this.active]!.world;
  }

  private get centre(): Centre | null {
    return this.world.centre;
  }

  private toMenu(): void {
    this.state = 'menu';
    this.blurSpeed = 0;
    this.paused = false;
    this.ui.damage(null);
    this.model.group.visible = this.rider.group.visible = false;
    this.dust.clear();
    this.input.clearActions();
    this.setLevel(Math.max(0, this.active));
    this.ui.showMenu(this.active);
    this.camSnap = true;
  }

  private placeAt(s: number, speed: number, track = this.world.track): void {
    track.pointAt(s, this.pt);
    this.place(this.pt.x, this.pt.z, this.pt.tx, this.pt.tz, speed);
    this.progress = s;
  }

  private place(x: number, z: number, dx: number, dz: number, speed: number): void {
    this.sim.reset(x, z, dx, dz, speed);
    this.sim.toWorld(0, 0, 0, this.currPos);
    this.currQ.set(this.sim.qx, this.sim.qy, this.sim.qz, this.sim.qw);
    this.prevPos.copy(this.currPos);
    this.prevQ.copy(this.currQ);
    this.acc = 0;
    this.camSnap = true;
  }

  /** Stand the bike in the top clearing, looking down the hill. */
  private toTop(): void {
    const top = this.centre!.top;
    this.place(top.x, top.z - 4, 0, 1, 0);
    this.run.clear();
    this.waiting = 0;
    this.progress = 0;
  }

  private startRun(i: number): void {
    this.setLevel(i);
    const track = this.world.track;
    const free = !!this.centre;
    this.record = free ? null : loadRecord(WORLDS[i].id);
    this.leaveGarage();
    this.model.group.visible = this.rider.group.visible = true;
    this.parkTruck();
    this.rider.setFirstPerson(this.helmetView);
    if (free) this.toTop();
    else this.placeAt(0, 0);
    this.state = free ? 'riding' : 'countdown';
    this.paused = false;
    this.countdown = free ? 0 : 3.3;
    this.countdownShown = '';
    this.time = 0;
    this.crashes = 0;
    this.topSpeed = 0;
    this.nextCp = 0;
    this.splits = [];
    this.offTimer = 0;
    this.damageTime = 0;
    this.recorder.clear();
    this.dust.clear();
    this.input.clearActions();
    this.autopilot = this.demo && !free ? new Autopilot(track, { green: 11, blue: 11, red: 12, jump: 12, black: 11, double: 9, centre: 10, triple: 9 }[WORLDS[i].grade]) : null;
    this.ui.showRide(WORLDS[i]);
    this.ui.damage(null);
    this.input.blockCrouch();
  }

  private setPaused(p: boolean): void {
    if (this.state !== 'riding' && this.state !== 'countdown') return;
    this.paused = p;
    if (p) this.showPause();
    else this.ui.hideOverlays();
    this.input.blockCrouch();
    this.input.clearActions();
  }

  private showPause(): void {
    this.ui.showPause({
      level: WORLDS[this.active],
      time: this.time,
      speed: this.topSpeed,
      crashes: this.crashes,
      progress: this.progress / (this.run.trail >= 0 && this.centre ? this.world.tracks[this.run.trail] : this.world.track).length,
    });
  }

  private respawn(): void {
    const track = this.world.track;
    if (!this.centre) {
      const cp = this.nextCp > 0 ? track.checkpoints[this.nextCp - 1] : 0;
      this.placeAt(cp + (this.nextCp > 0 ? 2 : 0), this.nextCp > 0 ? 4 : 0);
    } else if (this.run.trail >= 0) {
      const track = this.world.tracks[this.run.trail];
      this.placeAt(this.run.respawnAt(track.checkpoints), 3, track);
      this.run.progress = this.progress;
    }
    else this.toTop();
    this.offTimer = 0;
    this.ui.crash(false);
    this.input.blockCrouch();
    this.rider.setFirstPerson(this.helmetView);
    if (this.autopilot) this.autopilot.s = this.progress;
  }

  private get helmetView(): boolean {
    return VIEWS[this.settings.view] === 'Helmet';
  }

  private applySettings(): void {
    this.sim.airHelp = this.settings.airHelp;
    this.rider.setFirstPerson(this.helmetView && !this.sim.crashed);
    this.camSnap = true;
  }

  private frame(now: number): void {
    const dt = Math.min(MAX_FRAME, (now - this.last) / 1000);
    this.last = now;
    this.input.update(dt);
    if (this.input.take('mute')) this.audio.toggleMute();

    if (this.state === 'menu') {
      this.ui.navigate(this.input);
      if (this.inGarage) {
        this.garage.spin(this.input.look.x, this.input.look.y, dt);
        this.garage.update(dt);
        this.audio.update(this.sim, false);
      } else this.updateMenuCamera(dt);
    } else if (this.state === 'uplift') {
      this.updateUplift(dt);
    } else if (this.state === 'replay') {
      this.updateReplay(dt);
    } else if (this.state !== 'loading') {
      this.updateRide(dt);
    }
    windTime.value += dt;
    if (this.active >= 0 && !this.inGarage) {
      const v = this.visuals[this.active]!;
      v.sky.update(this.camera);
      const detail = [0.45, 0.65, 0.85, 1][this.quality];
      v.plants.update(this.camera.position, detail);
      v.scenery.update(this.camera.position, detail);
    }
    if (!this.skipDraw) {
      if (this.inGarage) this.post.render(this.garage.scene, this.garage.camera, { exposure: 1.05, speed: 0, time: windTime.value });
      else this.post.render(this.scene, this.camera, { exposure: this.exposure, speed: this.blurSpeed, time: windTime.value });
    }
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

  private updateRide(real: number): void {
    let dt = real;
    const input = this.input;
    if (input.take('pause')) {
      if (this.state === 'finished') this.toMenu();
      else this.setPaused(!this.paused);
      if (this.state === 'menu') return;
    }
    if (this.paused || this.state === 'finished') {
      this.ui.navigate(input);
      if (this.state === 'menu' || this.state === 'countdown' || this.state === 'replay' || this.state === 'loading') return;
    }
    if (this.paused) {
      if (input.take('back')) this.setPaused(false);
      else if (input.take('restart')) this.startRun(this.active);
      this.audio.update(this.sim, false);
      return;
    }
    if (this.state !== 'finished') {
      if (input.take('restart')) {
        this.startRun(this.active);
        return;
      }
      if (input.take('camera')) {
        this.settings.view = (this.settings.view + 1) % VIEWS.length;
        saveSettings(this.settings);
        this.ui.refreshSettings();
        this.applySettings();
        this.ui.view(VIEWS[this.settings.view]);
      }
    }

    const sim = this.sim;
    const c = this.controls;
    if (sim.crashed && this.state === 'riding') {
      dt *= this.crashCam.timeScale;
      if (this.crashCam.elapsed > 0.35 && input.take('reset')) this.respawn();
    }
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
      if (input.take('reset') && this.time > 0.5) {
        // In the bottom clearing the same button calls the truck.
        if (this.atBottom() && !sim.crashed) return this.startUplift();
        this.respawn();
      }
      Object.assign(c, this.autopilot ? this.autopilot.update(sim) : input.controls);
      if (!this.autopilot) {
        if (this.settings.pumpHelp) pumpHelp(sim, this.world, c);
        if (this.settings.steerHelp) steerHelp(sim, this.centre && this.run.trail >= 0 ? this.world.tracks[this.run.trail] : this.world.track, c);
      }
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
    this.animate(sim, dt, sim.crashed ? sim.ragdoll.pos : null);
    this.recorder.record(dt, sim, this.crank, this.renderPos, this.renderQ);
    this.blurSpeed += ((sim.crashed ? 0 : Math.max(0, Math.min(1, (sim.speed - 4) / 9))) - this.blurSpeed) * Math.min(1, dt * 4);
    if (sim.crashed && this.state === 'riding') this.updateCrash(real);
    else this.updateChaseCamera(dt);
    this.updateDamage(real);
    this.audio.update(sim, true);
    this.topSpeed = Math.max(this.topSpeed, sim.crashed ? 0 : sim.speed);
    this.ui.hud(real, this.time, sim.speed);
  }

  /** What the crash did, shown as it happens and left up for a while after getting back on. */
  private updateDamage(real: number): void {
    const doll = this.sim.ragdoll;
    if (this.sim.crashed) {
      this.damageTime = 6;
      // Nothing to report until the body has actually landed.
      if (doll.time > 0.5) this.ui.damage(injuries(doll.impacts, doll.scraped, this.sim.crashReason));
    } else if (this.damageTime > 0 && (this.damageTime -= real) <= 0) this.ui.damage(null);
  }

  private atBottom(): boolean {
    const b = this.centre?.bottom;
    return !!b && Math.hypot(this.sim.px - b.x, this.sim.pz - b.z) < b.r;
  }

  // --- Uplift ----------------------------------------------------------------------------

  private startUplift(): void {
    this.state = 'uplift';
    this.upliftS = this.centre!.road.length;
    this.truck.visible = true;
    this.rider.group.visible = false;
    this.dust.clear();
    this.blurSpeed = 0;
    this.camSnap = true;
    this.input.clearActions();
    this.ui.damage(null);
    this.ui.toast('Uplift', 'A to skip', 3);
    this.ui.uplift(true);
  }

  private updateUplift(dt: number): void {
    const input = this.input;
    if (input.take('pause')) return this.toMenu();
    this.upliftS -= TRUCK_SPEED * dt;
    if (input.take('confirm') || input.take('reset') || this.upliftS <= 4) {
      this.parkTruck();
      this.rider.group.visible = true;
      this.ui.uplift(false);
      this.toTop();
      this.state = 'riding';
      this.input.blockCrouch();
      this.input.clearActions();
      return;
    }
    // Up the road, so heading back along it.
    const p = this.pt;
    this.centre!.road.pointAt(this.upliftS, p);
    const dx = -p.tx;
    const dz = -p.tz;
    const y = this.world.heightAt(p.x, p.z);
    const pitch = Math.atan2(this.world.heightAt(p.x + dx * 1.6, p.z + dz * 1.6) - this.world.heightAt(p.x - dx * 1.6, p.z - dz * 1.6), 3.2);
    this.truck.position.set(p.x, y, p.z);
    this.truck.rotation.set(-pitch, Math.atan2(dx, dz), 0, 'YXZ');
    this.truck.updateMatrixWorld();
    // The bike rides with its front wheel hung over the tailgate.
    this.model.group.position.copy(this.truck.localToWorld(this.v1.set(0, 1.5, -1.9)));
    this.model.group.quaternion.copy(this.truck.quaternion).multiply(this.rockQ.setFromAxisAngle(this.v2.set(0, 1, 0), Math.PI));
    const want = this.v3.set(p.x - dx * 8 + dz * 2.5, 0, p.z - dz * 8 - dx * 2.5);
    want.y = Math.max(y + 3.6, this.world.heightAt(want.x, want.z) + 1);
    if (this.camSnap) this.camPos.copy(want);
    else this.camPos.lerp(want, 1 - Math.exp(-dt * 6));
    this.camSnap = false;
    this.camera.position.copy(this.camPos);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this.v2.set(p.x, y + 1.4, p.z));
    this.camera.fov = 62;
    this.camera.updateProjectionMatrix();
    this.placeSun(this.truck.position);
    this.ui.hud(dt, this.time, TRUCK_SPEED);
    this.audio.update(this.sim, false);
  }

  // --- Replay ----------------------------------------------------------------------------

  private startReplay(): void {
    if (this.recorder.duration <= 0) return;
    this.ghost = new BikeSim(this.world, this.model.spec);
    const r = this.replay;
    r.from = this.state as 'riding' | 'countdown' | 'finished';
    r.t = 0;
    r.playing = true;
    r.rate = 1;
    r.crashed = false;
    this.state = 'replay';
    this.paused = false;
    this.camSnap = true;
    this.dust.clear();
    this.ui.damage(null);
    this.ui.showReplay(true);
    this.input.clearActions();
  }

  private endReplay(): void {
    this.ui.showReplay(false);
    this.camSnap = true;
    // Put the bike and rider back where the ride left them.
    this.animate(this.sim, 0, this.sim.crashed ? this.sim.ragdoll.pos : null);
    this.updateChaseCamera(0);
    this.rider.setFirstPerson(this.helmetView && !this.sim.crashed);
    this.input.clearActions();
    if (this.replay.from === 'finished') {
      this.state = 'finished';
      this.ui.showFinishAgain();
    } else {
      this.state = this.replay.from;
      this.paused = true;
      this.showPause();
    }
  }

  private updateReplay(dt: number): void {
    const input = this.input;
    const r = this.replay;
    if (input.take('back') || input.take('pause') || input.take('reset')) return this.endReplay();
    const end = this.recorder.duration;
    if (input.take('confirm')) {
      if (r.t >= end) r.t = 0;
      r.playing = r.t === 0 || !r.playing;
    }
    if (input.take('up')) r.rate = Math.min(2, r.rate * 2);
    if (input.take('down')) r.rate = Math.max(0.25, r.rate / 2);
    if (input.take('camera')) {
      r.view = (r.view + 1) % REPLAY_VIEWS.length;
      this.camSnap = true;
    }
    const scrub = input.controls.steer;
    if (Math.abs(scrub) > 0.2) r.playing = false;
    r.t = Math.max(0, Math.min(end, r.t + (Math.abs(scrub) > 0.2 ? scrub * 5 * dt : r.playing ? r.rate * dt : 0)));

    const ghost = this.ghost;
    const f = this.recorder.apply(r.t, ghost, this.renderPos, this.renderQ, this.ghostDoll)!;
    this.crank = f.crank;
    this.animate(ghost, 0, f.crashed ? this.ghostDoll : null);
    this.replayCamera(dt, f.crashed);
    this.ui.replay(r.t, end, r.playing ? r.rate : 0, REPLAY_VIEWS[r.view]);
    this.audio.update(this.sim, false);
  }

  private replayCamera(dt: number, crashed: boolean): void {
    const view = REPLAY_VIEWS[this.replay.view];
    const cam = this.camera;
    const focus = this.v1.copy(crashed ? this.ghostDoll[J.hip] : this.renderPos);
    focus.y += crashed ? 0.2 : 0.75;
    const g = this.ghost;
    const v = Math.hypot(g.vx, g.vz);
    if (v > 2.5 && !crashed) this.camDir.set(g.vx / v, 0, g.vz / v);
    const pos = this.v3;
    this.replay.angle += this.input.look.x * dt * 2.5;
    if (view === 'Chase') pos.copy(focus).addScaledVector(this.camDir, -3.6).y += 1.1;
    else if (view === 'Side') pos.set(focus.x + this.camDir.z * 4.5, focus.y + 0.4, focus.z - this.camDir.x * 4.5);
    else if (view === 'Orbit') pos.set(focus.x + Math.sin(this.replay.angle) * 4.5, focus.y + 1.4, focus.z + Math.cos(this.replay.angle) * 4.5);
    else {
      // A camera by the side of the trail, moved on once the rider has gone by.
      if (this.camSnap || this.trackside.distanceTo(focus) > 22) {
        this.trackside.copy(focus).addScaledVector(this.camDir, 11);
        this.trackside.x += this.camDir.z * 3.5;
        this.trackside.z -= this.camDir.x * 3.5;
        this.trackside.y = this.world.heightAt(this.trackside.x, this.trackside.z) + 1.5;
      }
      pos.copy(this.trackside);
    }
    pos.y = Math.max(pos.y, this.world.heightAt(pos.x, pos.z) + 0.6);
    if (this.camSnap || view === 'Trackside') this.camPos.copy(pos);
    else this.camPos.lerp(pos, 1 - Math.exp(-dt * 10));
    this.camSnap = false;
    cam.position.copy(this.camPos);
    cam.up.set(0, 1, 0);
    cam.lookAt(focus);
    cam.fov = view === 'Trackside' ? 38 : 60;
    cam.updateProjectionMatrix();
    this.placeSun(focus);
  }

  /** Pose the bike and rider from the simulation, or from a replayed copy of it. */
  private animate(sim: BikeSim, dt: number, doll: THREE.Vector3[] | null): void {
    if (sim === this.sim) {
      // Cranks follow the pedalling, then drift back to level.
      const d = sim.crank - this.lastCrank;
      this.lastCrank = sim.crank;
      if (d > 0) this.crank += d;
      else if (!sim.crashed) {
        const level = Math.round((this.crank - Math.PI / 2) / Math.PI) * Math.PI + Math.PI / 2;
        this.crank += (level - this.crank) * Math.min(1, dt * 6);
      }
      if (!sim.crashed) sim.crankPose = this.crank;
    }
    this.model.group.position.copy(this.renderPos);
    this.model.group.quaternion.copy(this.renderQ);
    const rock = doll ? 0 : sprintRock(sim, this.crank);
    if (rock !== 0) {
      // Rock about the line through the tyres, not the bottom bracket.
      const bb = sim.spec.bb;
      this.model.group.position.add(this.v1.set(-bb * Math.sin(rock), bb * (Math.cos(rock) - 1), 0).applyQuaternion(this.renderQ));
      this.model.group.quaternion.multiply(this.rockQ.setFromAxisAngle(this.v1.set(0, 0, 1), rock));
    }
    this.model.poseFrom(sim, this.crank);
    if (doll) this.rider.crash(doll);
    else this.rider.ride(sim, this.crank, this.renderPos, this.renderQ);
  }

  private updateCrash(real: number): void {
    const doll = this.sim.ragdoll;
    if (doll.hit > 2) {
      this.audio.land(Math.min(9, doll.hit));
      this.input.rumble(Math.min(1, doll.hit / 9), 120);
      this.shake = Math.max(this.shake, Math.min(1, doll.hit / 8));
      const p = doll.pos[J.hip];
      this.burst(p.x, this.world.heightAt(p.x, p.z), p.z, Math.round(4 + doll.hit * 3), 0.8 + doll.hit * 0.15);
      doll.hit = 0;
    }
    this.shake = Math.max(0, this.shake - real * 3);
    const done = this.crashCam.update(real, this.sim, this.world, this.camera, this.shake);
    this.placeSun(this.crashCam.target);
    if (done) this.respawn();
  }

  // --- Garage ----------------------------------------------------------------------------

  private wireGarage(canvas: HTMLCanvasElement): void {
    this.panel.onBuild = (rebuild) => {
      if (rebuild) this.model.setBuild(this.panel.build);
      else {
        this.model.repaint(this.panel.build);
        this.model.setNumberColour(this.panel.build.paint.number);
      }
      this.rider.setBuild(this.panel.build);
      if (rebuild) this.sim.setSpec(this.model.spec);
    };
    this.panel.onTab = (t) => (this.garage.view = t);
    this.panel.onPush = () => this.garage.push();
    this.ui.onPage = (p) => {
      if (p === 'garage') this.enterGarage();
      else this.leaveGarage();
    };
    let down: { x: number; y: number; moved: number } | null = null;
    canvas.addEventListener('pointerdown', (e) => {
      if (!this.inGarage) return;
      down = { x: e.clientX, y: e.clientY, moved: 0 };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!down || !this.inGarage) return;
      const dx = e.clientX - down.x;
      const dy = e.clientY - down.y;
      down.moved += Math.abs(dx) + Math.abs(dy);
      down.x = e.clientX;
      down.y = e.clientY;
      if (down.moved > 4) this.garage.drag(dx, dy);
    });
    canvas.addEventListener('pointerup', (e) => {
      if (down && down.moved <= 4 && this.inGarage) {
        const part = this.garage.pick((e.clientX / window.innerWidth) * 2 - 1, 1 - (e.clientY / window.innerHeight) * 2);
        if (part) this.panel.select(part);
      }
      down = null;
    });
    canvas.addEventListener('wheel', (e) => this.inGarage && this.garage.zoom(e.deltaY), { passive: true });
  }

  private enterGarage(): void {
    if (this.inGarage) return;
    this.inGarage = true;
    this.model.group.visible = true;
    this.garage.enter();
    this.post.setAtmosphere(0);
  }

  private leaveGarage(): void {
    if (!this.inGarage) return;
    this.inGarage = false;
    this.scene.add(this.model.group);
    this.model.group.visible = false;
    if (this.active >= 0) this.post.setTheme(this.world.level.theme);
    this.camSnap = true;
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
          // Flips first, then half turns called as spins; anything less is a whip.
          const deg = (e.whip * 180) / Math.PI;
          const flips = Math.abs(e.flips);
          const flip = flips ? `${['', '', 'Double ', 'Triple '][Math.min(flips, 3)]}${e.flips > 0 ? 'Backflip' : 'Frontflip'}` : '';
          const spin = deg > 140 ? `${Math.max(1, Math.round(deg / 180)) * 180}` : e.whip > 0.45 ? `Whip ${Math.round(deg)}°` : '';
          const trick = [flip, spin].filter(Boolean).join(' ');
          this.ui.toast(trick || feet(e.distance), trick ? `${feet(e.distance)}, ${e.airTime.toFixed(2)} s` : `${e.airTime.toFixed(2)} s in the air`);
        }
      } else if (e.type === 'crash') {
        this.audio.crash();
        this.input.rumble(1, 400);
        this.shake = 1;
        if (this.state === 'riding') {
          this.crashCam.start(sim, this.world);
          this.rider.setFirstPerson(false);
          this.ui.crash(true);
          this.input.clearActions();
          this.crashes++;
          this.ui.toast(WHY[e.reason], '', 2.2);
        }
      }
    }
    sim.events.length = 0;
  }

  private trackProgress(dt: number): void {
    if (this.centre) {
      this.roam(dt);
      return;
    }
    const sim = this.sim;
    const track = this.world.track;
    const located = track.locate(sim.px, sim.pz, this.loc);
    if (located && Math.abs(this.loc.s - this.progress) < 40) this.progress = this.loc.s;

    if (sim.crashed) return;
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

  /** Free riding: time the trail the rider is on, and offer the truck at the bottom. */
  private roam(dt: number): void {
    const sim = this.sim;
    const run = this.run;
    if (this.state !== 'riding') return;
    // The clock runs on through a crash.
    if (run.timed) run.time += dt;
    this.ui.timing(run.timed);
    this.time = run.time;
    if (sim.crashed) return;
    const trails = this.centre!.trails;
    const i = this.world.nearest(sim.px, sim.pz, this.loc);
    const track = i >= 0 ? this.world.tracks[i] : null;
    const margin = i === run.trail ? 3 : 0.5;
    if (track && i < trails.length && this.loc.d < track.widthAt(this.loc.s) + margin && this.loc.s > 12) {
      const e = run.move(i, this.loc.s, track.length, track.checkpoints);
      this.progress = run.progress;
      if (e) this.runEvent(e);
    }

    if (!this.atBottom()) this.waiting = 0;
    else {
      if (this.waiting === 0) this.ui.toast('Bottom clearing', 'Stop, or press B, for the truck', 3);
      // Standing still long enough means they are waiting for it.
      this.waiting += sim.speed < 1.5 ? dt : 1e-6;
      if (this.waiting > 1.2) this.startUplift();
    }
  }

  private runEvent(e: RunEvent): void {
    const trail = this.centre!.trails[e.trail];
    const id = `centre.${trail.name}`;
    const record = loadRecord(id);
    const count = trail.track.checkpoints.length;
    if (e.type === 'start') this.ui.toast(trail.name, trail.difficulty, 2.2);
    else if (e.type === 'checkpoint') {
      const ref = record?.splits[e.index - 1];
      if (this.run.timed) this.ui.split(e.time, ref);
      this.audio.chime(!this.run.timed || ref === undefined || e.time <= ref);
      this.ui.toast(`Checkpoint ${e.index} of ${count}`, this.run.timed ? formatTime(e.time) : '', 1.6);
    } else {
      const best = !record || e.time < record.best;
      this.audio.chime(best);
      this.ui.toast(`${trail.name} ${formatTime(e.time)}`, best ? 'New best' : `Best ${formatTime(record!.best)}`, 4);
      if (best && this.run.splits.length === count + 1) saveRecord(id, { best: e.time, splits: [...this.run.splits] });
    }
  }

  private finish(): void {
    const level = WORLDS[this.active];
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
    });
    if (isBest && !this.demo) saveRecord(level.id, { best: this.time, splits: [...this.splits] });
    this.input.clearActions();
  }

  private burst(x: number, y: number, z: number, n: number, power: number): void {
    const col = this.visuals[this.active]!.dustColor;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = power * (0.3 + Math.random());
      this.dust.emit(x, y + 0.05, z, Math.cos(a) * r, 0.4 + Math.random() * power * 0.6, Math.sin(a) * r, col, 0.07 + Math.random() * 0.1, 0.4 + Math.random() * 0.5);
    }
  }

  private emitDust(dt: number): void {
    const sim = this.sim;
    if (sim.crashed) return;
    const col = this.visuals[this.active]!.dustColor;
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
    if (sim.crashed) focus.copy(sim.ragdoll.pos[J.hip]);
    else focus.copy(this.renderPos).addScaledVector(this.v2.set(0, 1, 0), 0.75);

    // Heading: follow the direction of travel so whips and slides read on screen.
    const want = this.v2;
    const vh = Math.hypot(sim.vx, sim.vz);
    const f = sim.forward;
    if (vh > 2.5 && !sim.crashed) want.set(sim.vx / vh, 0, sim.vz / vh);
    else want.set(f.x, 0, f.z).normalize();
    if (!sim.crashed) {
      if (this.camSnap) this.camDir.copy(want);
      else this.camDir.lerp(want, 1 - Math.exp(-dt * 8)).normalize();
    }
    this.shake = Math.max(0, this.shake - dt * 3.5);
    const rough = sim.crashed ? 0 : Math.min(1, sim.speed / 16) * 0.012;
    const sh = this.shake * 0.09 + rough;

    const view = sim.crashed ? 'Chase' : VIEWS[this.settings.view];
    if (view === 'Helmet') {
      const head = this.rider.headWorld(this.v3);
      cam.position.copy(head).addScaledVector(this.camDir, 0.12);
      cam.position.y += 0.08;
      const pitch = Math.atan2(sim.vy, Math.max(vh, 2)) * 0.6;
      this.camLook.copy(cam.position).addScaledVector(this.camDir, 10);
      this.camLook.y += 10 * Math.tan(pitch) - 1.2;
      cam.up.set(0, 1, 0).applyAxisAngle(this.camDir, -sim.leanAngle * 0.55);
      cam.lookAt(this.camLook);
      cam.fov += (84 + Math.min(18, sim.speed) - cam.fov) * Math.min(1, dt * 4);
    } else {
      // Distance back, height, look-ahead, lens and how much the lens widens per m/s.
      const rig = {
        Chase: [3.1 + Math.min(0.6, sim.speed * 0.035), 0.95, 3.2, 63, 1.8],
        Close: [2.2, 0.55, 3.6, 70, 1.8],
        High: [6.2, 3.1, 3, 54, 1],
        // Three-quarter view from close by, inside the course tape.
        Side: [1.5, 1.1, 0.5, 52, 0.9],
      }[view];
      const [dist, height, ahead, lens, widen] = rig;
      const target = this.v3.copy(focus).addScaledVector(this.camDir, -dist);
      // The side view stands off to the rider's left.
      if (view === 'Side') (target.x += this.camDir.z * 2), (target.z -= this.camDir.x * 2);
      target.y += height;
      const ground = world.heightAt(target.x, target.z) + (view === 'Close' ? 0.5 : 0.75);
      if (target.y < ground) target.y = ground;
      if (this.camSnap) this.camPos.copy(target);
      else {
        const k = 1 - Math.exp(-dt * (sim.crashed ? 1.5 : 11));
        this.camPos.lerp(target, k);
        const g2 = world.heightAt(this.camPos.x, this.camPos.z) + 0.6;
        if (this.camPos.y < g2) this.camPos.y = g2;
      }
      const look = this.v2.copy(focus).addScaledVector(this.camDir, sim.crashed ? 0 : ahead);
      if (this.camSnap) this.camLook.copy(look);
      else this.camLook.lerp(look, 1 - Math.exp(-dt * 12));
      cam.position.copy(this.camPos);
      cam.position.x += (Math.random() - 0.5) * sh;
      cam.position.y += (Math.random() - 0.5) * sh;
      cam.up.set(0, 1, 0).applyAxisAngle(this.camDir, -sim.leanAngle * 0.12);
      cam.lookAt(this.camLook);
      cam.fov += (lens + Math.min(28, sim.speed * widen) - cam.fov) * Math.min(1, dt * 3);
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
