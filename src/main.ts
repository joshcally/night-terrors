import "./style.css";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

type GamePhase = "ready" | "playing" | "paused" | "dead";
type WeaponName = "rifle" | "shotgun" | "rocket" | "flamethrower" | "chainsaw" | "grenade";

type Keys = Record<string, boolean>;

interface Wall {
  box: THREE.Box3;
}

// One placement of an instanced scatter geometry (position is the instance
// origin, usually at terrain level because geometries are built base-at-origin).
interface ScatterTransform {
  x: number;
  y: number;
  z: number;
  rotationX?: number;
  rotationY?: number;
  rotationZ?: number;
  scale?: number;
  scaleX?: number;
  scaleY?: number;
  scaleZ?: number;
  color?: THREE.Color;
}

interface Pickup {
  mesh: THREE.Mesh;
  type: "health" | "ammo";
  amount: number;
  radius: number;
  consumed: boolean;
}

interface WeaponPickup {
  mesh: THREE.Group;
  weapon: WeaponName;
  radius: number;
}

interface Enemy {
  group: THREE.Group;
  body: THREE.Mesh;
  head: THREE.Mesh;
  health: number;
  maxHealth: number;
  speed: number;
  damage: number;
  attackCooldown: number;
  radius: number;
  score: number;
  lastPosition: THREE.Vector3;
  stuckTimer: number;
  unstickTimer: number;
  unstickDir: THREE.Vector3;
  // Set when the enemy is killed: seconds left in the collapse animation.
  dying?: number;
}

interface Particle {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  life: number;
  maxLife: number;
  gravity: number;
  // Pooled particles share the small-spark geometry and go back to the pool on
  // death; non-pooled ones (shockwaves, casings) are simply removed.
  pooled: boolean;
}

interface RocketProjectile {
  mesh: THREE.Mesh;
  light: THREE.PointLight;
  previousPosition: THREE.Vector3;
  velocity: THREE.Vector3;
  distance: number;
  maxDistance: number;
}

interface GrenadeProjectile {
  mesh: THREE.Mesh;
  light: THREE.PointLight;
  previousPosition: THREE.Vector3;
  velocity: THREE.Vector3;
  fuse: number;
  bounces: number;
  radius: number;
}

interface SparkPellet {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  life: number;
  maxLife: number;
}

interface FirePatch {
  mesh: THREE.Mesh;
  life: number;
  maxLife: number;
}

interface FlameProjectile {
  mesh: THREE.Mesh;
  previousPosition: THREE.Vector3;
  velocity: THREE.Vector3;
  distance: number;
  maxDistance: number;
  life: number;
}

const app = document.querySelector<HTMLDivElement>("#app");

if (!app) {
  throw new Error("App root missing");
}

class AudioSystem {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private ambient: OscillatorNode | null = null;

  resume() {
    if (!this.context) {
      this.context = new AudioContext();
      this.master = this.context.createGain();
      this.master.gain.value = 0.18;
      this.master.connect(this.context.destination);
      this.startAmbient();
    }

    if (this.context.state === "suspended") {
      void this.context.resume();
    }
  }

  shot() {
    this.tone(72, 0.055, "sawtooth", 0.42);
    this.noise(0.04, 0.22);
  }

  flamethrower() {
    this.filteredNoise(0.35, 0.32, 700, 0.8);
    this.tone(54, 0.32, "sawtooth", 0.16);
  }

  explosion() {
    this.tone(120, 0.5, "sine", 0.55);
    this.tone(60, 0.6, "sawtooth", 0.4);
  }

  hit() {
    this.tone(190, 0.05, "square", 0.2);
  }

  hurt() {
    this.tone(48, 0.12, "sawtooth", 0.36);
  }

  pickup() {
    this.tone(540, 0.08, "sine", 0.2);
    window.setTimeout(() => this.tone(780, 0.08, "sine", 0.16), 60);
  }

  wave() {
    this.tone(112, 0.2, "triangle", 0.32);
    window.setTimeout(() => this.tone(168, 0.16, "triangle", 0.22), 120);
  }

  private startAmbient() {
    if (!this.context || !this.master) return;
    const oscillator = this.context.createOscillator();
    const gain = this.context.createGain();
    oscillator.type = "sine";
    oscillator.frequency.value = 36;
    gain.gain.value = 0.08;
    oscillator.connect(gain);
    gain.connect(this.master);
    oscillator.start();
    this.ambient = oscillator;
  }

  private tone(frequency: number, duration: number, type: OscillatorType, volume: number) {
    if (!this.context || !this.master) return;
    const oscillator = this.context.createOscillator();
    const gain = this.context.createGain();
    const now = this.context.currentTime;
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, now);
    oscillator.frequency.exponentialRampToValueAtTime(Math.max(20, frequency * 0.55), now + duration);
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    oscillator.connect(gain);
    gain.connect(this.master);
    oscillator.start(now);
    oscillator.stop(now + duration);
  }

  private noise(duration: number, volume: number) {
    if (!this.context || !this.master) return;
    const sampleRate = this.context.sampleRate;
    const buffer = this.context.createBuffer(1, Math.floor(sampleRate * duration), sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) {
      data[i] = Math.random() * 2 - 1;
    }
    const source = this.context.createBufferSource();
    const gain = this.context.createGain();
    gain.gain.value = volume;
    source.buffer = buffer;
    source.connect(gain);
    gain.connect(this.master);
    source.start();
  }

  private filteredNoise(duration: number, volume: number, frequency: number, q: number) {
    if (!this.context || !this.master) return;
    const sampleRate = this.context.sampleRate;
    const buffer = this.context.createBuffer(1, Math.floor(sampleRate * duration), sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
    }
    const source = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    const gain = this.context.createGain();
    const now = this.context.currentTime;
    source.buffer = buffer;
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(frequency, now);
    filter.frequency.exponentialRampToValueAtTime(180, now + duration);
    filter.Q.value = q;
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    source.start();
  }
}

class HorrorFpsGame {
  private readonly renderer = new THREE.WebGLRenderer({ antialias: true });
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.1, 120);
  private readonly clock = new THREE.Clock();
  private readonly raycaster = new THREE.Raycaster();
  private readonly keys: Keys = {};
  private readonly walls: Wall[] = [];
  private readonly pickups: Pickup[] = [];
  private readonly weaponPickups: WeaponPickup[] = [];
  private readonly enemies: Enemy[] = [];
  private readonly particles: Particle[] = [];
  private readonly rockets: RocketProjectile[] = [];
  private readonly grenades: GrenadeProjectile[] = [];
  private readonly sparkPellets: SparkPellet[] = [];
  private readonly firePatches: FirePatch[] = [];
  private readonly flameProjectiles: FlameProjectile[] = [];
  private readonly forestSpawnPoints = [
    new THREE.Vector3(-58, 0, -52),
    new THREE.Vector3(0, 0, -64),
    new THREE.Vector3(58, 0, -52),
    new THREE.Vector3(66, 0, -3),
    new THREE.Vector3(58, 0, 52),
    new THREE.Vector3(0, 0, 64),
    new THREE.Vector3(-58, 0, 52),
    new THREE.Vector3(-66, 0, 3),
    new THREE.Vector3(-42, 0, -62),
    new THREE.Vector3(42, 0, -62),
    new THREE.Vector3(42, 0, 62),
    new THREE.Vector3(-42, 0, 62),
    new THREE.Vector3(-68, 0, -28),
    new THREE.Vector3(68, 0, 28)
  ];
  // City spawn points sit on the avenues of the street grid (multiples of 24, the
  // clear streets), out near the perimeter so enemies stream in down the streets.
  private readonly citySpawnPoints = [
    new THREE.Vector3(-48, 0, -48),
    new THREE.Vector3(0, 0, -48),
    new THREE.Vector3(48, 0, -48),
    new THREE.Vector3(48, 0, 0),
    new THREE.Vector3(48, 0, 48),
    new THREE.Vector3(0, 0, 48),
    new THREE.Vector3(-48, 0, 48),
    new THREE.Vector3(-48, 0, 0),
    new THREE.Vector3(-24, 0, -48),
    new THREE.Vector3(24, 0, -48),
    new THREE.Vector3(24, 0, 48),
    new THREE.Vector3(-24, 0, 48),
    new THREE.Vector3(-48, 0, -24),
    new THREE.Vector3(48, 0, 24)
  ];
  private spawnPoints: THREE.Vector3[] = this.forestSpawnPoints;
  private currentWorld: "forest" | "city" = "forest";
  // Holds every static environment mesh/light so a whole world can be torn down
  // at once (see clearWorld). Enemies, projectiles, pickups and the weapon model
  // are tracked separately and stay parented to the scene.
  private readonly worldGroup = new THREE.Group();
  private readonly cabins = [
    { x: 14, z: -22, weapon: "shotgun" as const },
    { x: -42, z: -34, weapon: "rocket" as const },
    { x: 46, z: 30, weapon: "chainsaw" as const },
    { x: -26, z: 48, weapon: "grenade" as const },
    { x: 6, z: 55, weapon: "flamethrower" as const }
  ];
  private readonly audio = new AudioSystem();
  // Shared geometries/materials/textures that survive world teardown; clearWorld
  // skips disposing anything registered here.
  private readonly persistentResources = new Set<THREE.BufferGeometry | THREE.Material | THREE.Texture>();
  private forestAssets: ReturnType<HorrorFpsGame["buildForestAssets"]> | null = null;
  private cityAssets: ReturnType<HorrorFpsGame["buildCityAssets"]> | null = null;
  private zombieAssets: ReturnType<HorrorFpsGame["buildZombieAssets"]> | null = null;
  private readonly particleGeometry = new THREE.SphereGeometry(0.045, 8, 6);
  private readonly particleMaterials = new Map<number, THREE.MeshBasicMaterial>();
  private readonly particlePool: THREE.Mesh[] = [];
  private readonly shockwaveGeometry = new THREE.SphereGeometry(0.7, 18, 12);
  private readonly rocketShockwaveMaterial = new THREE.MeshBasicMaterial({ color: 0xffd28a, transparent: true, opacity: 0.42 });
  private readonly grenadeShockwaveMaterial = new THREE.MeshBasicMaterial({ color: 0xcaf59a, transparent: true, opacity: 0.42 });
  private readonly firePatchGeometry = new THREE.ConeGeometry(0.22, 0.62, 8);
  private readonly firePatchMaterial = new THREE.MeshBasicMaterial({ color: 0xff7a1c, transparent: true, opacity: 0.8 });
  private readonly sparkGeometry = new THREE.CapsuleGeometry(0.025, 0.42, 4, 6);
  private readonly sparkMaterial = new THREE.MeshBasicMaterial({ color: 0xffc15a });
  private readonly flameGeometry = new THREE.SphereGeometry(0.24, 10, 8);
  private readonly flameMaterial = new THREE.MeshBasicMaterial({ color: 0xff7a1c, transparent: true, opacity: 0.86 });
  private readonly rocketGeometry = new THREE.SphereGeometry(0.16, 12, 8);
  private readonly rocketMaterial = new THREE.MeshBasicMaterial({ color: 0xffc35b });
  private readonly grenadeGeometry = new THREE.SphereGeometry(0.1, 12, 8);
  private readonly grenadeMaterial = new THREE.MeshBasicMaterial({ color: 0x9be35b });
  private readonly casingGeometry = new THREE.BoxGeometry(0.028, 0.028, 0.07);
  private readonly casingMaterial = new THREE.MeshBasicMaterial({ color: 0xd9a441 });
  private muzzleFlash: THREE.Sprite | null = null;
  private muzzleFlashTime = 0;
  private readonly scorchGeometry = new THREE.CircleGeometry(1, 20).rotateX(-Math.PI / 2);
  private readonly scorchMarks: { mesh: THREE.Mesh; material: THREE.MeshBasicMaterial; life: number }[] = [];
  private readonly scorchLife = 6;
  private moon!: THREE.DirectionalLight;
  private statsOverlay: HTMLDivElement | null = null;
  private statsFrames = 0;
  private statsLast = performance.now();
  private fireflies: THREE.Points | null = null;
  private fireflyBase: Float32Array | null = null;
  private readonly forward = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly move = new THREE.Vector3();
  private readonly temp = new THREE.Vector3();
  private readonly playerRadius = 0.48;
  private readonly playerEyeHeight = 1.65;
  private readonly gravity = 18;
  private readonly jumpVelocity = 7.8;
  private readonly worldSize = 144;
  private readonly floorMaterial = new THREE.MeshStandardMaterial({ color: 0x2e3b2a, roughness: 0.82, metalness: 0.04 });
  private readonly wallMaterial = new THREE.MeshStandardMaterial({ color: 0x68706a, roughness: 0.9, metalness: 0.03 });
  private readonly enemyMaterial = new THREE.MeshStandardMaterial({ color: 0x829172, roughness: 0.9, metalness: 0.02 });
  private readonly enemyCoreMaterial = new THREE.MeshStandardMaterial({
    color: 0xf3f7b6,
    emissive: 0xd6ef55,
    emissiveIntensity: 1.8
  });
  private readonly weaponGroup = new THREE.Group();
  private readonly muzzleLight = new THREE.PointLight(0xffb35c, 0, 8);
  private chainsawPivot: THREE.Group | null = null;
  private chainsawAssembly: THREE.Group | null = null;
  private readonly overlay: HTMLDivElement;
  private readonly healthFill: HTMLDivElement;
  private readonly ammoValue: HTMLSpanElement;
  private readonly waveValue: HTMLSpanElement;
  private readonly scoreValue: HTMLSpanElement;
  private readonly timeValue: HTMLSpanElement;
  private readonly message: HTMLDivElement;
  private readonly messageTitle: HTMLHeadingElement;
  private readonly messageText: HTMLParagraphElement;
  private readonly actionButton: HTMLButtonElement;
  private readonly damageVignette: HTMLDivElement;
  private readonly waveFlash: HTMLDivElement;
  private phase: GamePhase = "ready";
  private yaw = 0;
  private pitch = 0;
  private health = 100;
  private ammo = 48;
  private magazine = 12;
  private readonly maxMagazine = 12;
  private currentWeapon: WeaponName = "rifle";
  private score = 0;
  private wave = 0;
  private nextWaveAt = 0;
  private waveSpawned = 0;
  private waveKilled = 0;
  private nextWaveQueued = false;
  private survivalTime = 0;
  private shootCooldown = 0;
  private reloadTime = 0;
  private damageFlash = 0;
  private wavePulse = 0;
  private runAnimation = 0;
  private chainsawSwingTime = 0;
  private readonly chainsawSwingDuration = 0.17;
  private verticalVelocity = 0;
  private grounded = true;

  private readonly isMobile = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  // Scatter-density multiplier: phones render fewer instances and at a lower
  // pixel ratio so the extra detail never costs them the frame rate.
  private readonly detailScale = this.isMobile ? 0.5 : 1;

  // Joystick touch tracking
  private joyId: number | null = null;
  private readonly joyOrigin = { x: 0, y: 0 };
  private readonly joyRadius = 56;
  private readonly joyDeadzone = 10;

  // Look-drag touch tracking
  private lookId: number | null = null;
  private lookLastX = 0;
  private lookLastY = 0;
  private readonly touchLookSensitivity = 0.006;

  // Mobile DOM (null on desktop — never created)
  private mobileControls: HTMLDivElement | null = null;
  private joystickBase: HTMLDivElement | null = null;
  private joystickThumb: HTMLDivElement | null = null;

  constructor(private readonly root: HTMLElement) {
    this.overlay = document.createElement("div");
    this.healthFill = document.createElement("div");
    this.ammoValue = document.createElement("span");
    this.waveValue = document.createElement("span");
    this.scoreValue = document.createElement("span");
    this.timeValue = document.createElement("span");
    this.message = document.createElement("div");
    this.messageTitle = document.createElement("h1");
    this.messageText = document.createElement("p");
    this.actionButton = document.createElement("button");
    this.damageVignette = document.createElement("div");
    this.waveFlash = document.createElement("div");
    this.setupRenderer();
    this.setupScene();
    this.setupHud();
    this.setupStatsOverlay();
    this.setupMobileControls();
    this.bindEvents();
    this.reset();
    this.render();
  }

  private setupRenderer() {
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, this.isMobile ? 1.5 : 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setClearColor(0x050607, 1);
    this.root.className = "game-shell";
    this.root.appendChild(this.renderer.domElement);
  }

  private setupScene() {
    this.scene.background = new THREE.Color(0x161b1d);
    this.scene.fog = new THREE.FogExp2(0x161b1d, 0.018);
    this.camera.position.set(0, 1.65, 6);
    this.scene.add(this.camera);
    this.scene.add(this.worldGroup);

    const ambient = new THREE.HemisphereLight(0xd8e0c4, 0x252a24, 0.78);
    this.scene.add(ambient);

    const moon = new THREE.DirectionalLight(0xd8e8ff, 1.15);
    moon.position.set(-36, 48, 24);
    moon.castShadow = true;
    const shadowSize = this.isMobile ? 1024 : 2048;
    moon.shadow.mapSize.set(shadowSize, shadowSize);
    // Tight ortho box that follows the player (see updateShadowCamera): sharper
    // shadows for the same texture size, and distant scenery never bloats it.
    moon.shadow.camera.left = -48;
    moon.shadow.camera.right = 48;
    moon.shadow.camera.top = 48;
    moon.shadow.camera.bottom = -48;
    moon.shadow.camera.near = 4;
    moon.shadow.camera.far = 150;
    moon.shadow.bias = -0.0004;
    moon.shadow.camera.updateProjectionMatrix();
    this.scene.add(moon, moon.target);
    this.moon = moon;

    this.createNightSky();
    this.createArena();
    this.createWeapon();
  }

  private createNightSky() {
    const moonMaterial = new THREE.MeshBasicMaterial({ color: 0xdfe8d2, fog: false });
    const moonDisc = new THREE.Mesh(new THREE.CircleGeometry(5.2, 48), moonMaterial);
    moonDisc.position.set(-42, 58, -82);
    moonDisc.lookAt(this.camera.position);
    this.scene.add(moonDisc);

    // Soft additive halo billboard behind the moon disc.
    const haloCanvas = document.createElement("canvas");
    haloCanvas.width = 128;
    haloCanvas.height = 128;
    const haloContext = haloCanvas.getContext("2d");
    if (haloContext) {
      const gradient = haloContext.createRadialGradient(64, 64, 6, 64, 64, 64);
      gradient.addColorStop(0, "rgba(223, 232, 210, 0.55)");
      gradient.addColorStop(0.35, "rgba(190, 205, 190, 0.18)");
      gradient.addColorStop(1, "rgba(190, 205, 190, 0)");
      haloContext.fillStyle = gradient;
      haloContext.fillRect(0, 0, 128, 128);
      const halo = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: new THREE.CanvasTexture(haloCanvas),
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          fog: false
        })
      );
      halo.position.set(-42, 58, -82.5);
      halo.scale.setScalar(30);
      this.scene.add(halo);
    }

    const starGeometry = new THREE.BufferGeometry();
    const starPositions: number[] = [];
    const starColors: number[] = [];
    const starTint = new THREE.Color();
    for (let i = 0; i < 1100; i += 1) {
      const theta = THREE.MathUtils.randFloat(0, Math.PI * 2);
      const radius = THREE.MathUtils.randFloat(90, 135);
      const y = THREE.MathUtils.randFloat(24, 96);
      starPositions.push(Math.cos(theta) * radius, y, Math.sin(theta) * radius);
      starTint.setHSL(THREE.MathUtils.randFloat(0.09, 0.62), 0.25, THREE.MathUtils.randFloat(0.45, 1));
      starColors.push(starTint.r, starTint.g, starTint.b);
    }
    starGeometry.setAttribute("position", new THREE.Float32BufferAttribute(starPositions, 3));
    starGeometry.setAttribute("color", new THREE.Float32BufferAttribute(starColors, 3));
    const stars = new THREE.Points(
      starGeometry,
      new THREE.PointsMaterial({
        vertexColors: true,
        size: 0.45,
        sizeAttenuation: true,
        fog: false
      })
    );
    this.scene.add(stars);
  }

  private setupHud() {
    this.overlay.className = "hud";
    this.healthFill.className = "meter-fill";
    this.ammoValue.className = "stat-value";
    this.waveValue.className = "stat-value";
    this.scoreValue.className = "stat-value";
    this.timeValue.className = "stat-value";

    this.overlay.innerHTML = `
      <div class="hud-top">
        <div class="hud-group">
          <div class="meter">
            <span class="meter-label">Health</span>
            <div class="meter-track"></div>
          </div>
          <div class="stat"><span class="stat-label">Ammo</span></div>
        </div>
        <div class="hud-group">
          <div class="stat"><span class="stat-label">Wave</span></div>
          <div class="stat"><span class="stat-label">Score</span></div>
        </div>
      </div>
      <div class="crosshair"></div>
      <div class="hud-bottom">
        <div class="stat"><span class="stat-label">Time</span></div>
      </div>
    `;

    this.overlay.querySelector(".meter-track")?.appendChild(this.healthFill);
    const stats = this.overlay.querySelectorAll(".stat");
    stats[0]?.appendChild(this.ammoValue);
    stats[1]?.appendChild(this.waveValue);
    stats[2]?.appendChild(this.scoreValue);
    stats[3]?.appendChild(this.timeValue);

    this.message.className = "message";
    this.messageTitle.textContent = "Night Terrors";
    this.messageText.textContent = this.isMobile
      ? "Survive the breach. Tap Enter to begin."
      : "Survive the breach. Click to enter the arena.";
    this.actionButton.className = "primary-button";
    this.actionButton.textContent = "Enter";
    const secondary = document.createElement("button");
    secondary.className = "secondary-button";
    secondary.textContent = this.isMobile
      ? "Left joystick: move  |  Drag right: look  |  Buttons: fire / jump / reload"
      : "Controls: WASD move, Space jump, mouse aim, click fire, R reload, Esc pause";
    secondary.disabled = true;
    const actions = document.createElement("div");
    actions.className = "message-actions";
    actions.append(this.actionButton, secondary);
    this.message.append(this.messageTitle, this.messageText, actions);
    this.overlay.appendChild(this.message);

    this.damageVignette.className = "damage-vignette";
    this.waveFlash.className = "wave-flash";
    this.root.append(this.overlay, this.damageVignette, this.waveFlash);
  }

  // Debug HUD behind ?stats=1: FPS plus renderer draw calls/triangles, the
  // numbers that prove added detail isn't costing frame rate.
  private setupStatsOverlay() {
    if (!new URLSearchParams(window.location.search).has("stats")) return;
    const overlay = document.createElement("div");
    overlay.className = "stats-overlay";
    overlay.textContent = "…";
    this.root.appendChild(overlay);
    this.statsOverlay = overlay;
  }

  private updateStatsOverlay() {
    if (!this.statsOverlay) return;
    this.statsFrames += 1;
    const now = performance.now();
    const elapsed = now - this.statsLast;
    if (elapsed < 500) return;
    const fps = Math.round((this.statsFrames * 1000) / elapsed);
    const info = this.renderer.info.render;
    this.statsOverlay.textContent = `${fps} fps · ${info.calls} calls · ${(info.triangles / 1000).toFixed(0)}k tris`;
    this.statsFrames = 0;
    this.statsLast = now;
  }

  private bindEvents() {
    window.addEventListener("resize", () => this.resize());
    window.addEventListener("keydown", (event) => {
      this.keys[event.code] = true;
      if (event.code === "KeyR") this.reload();
      if (event.code === "Space") {
        event.preventDefault();
        this.jump();
      }
      if (event.code === "Escape" && this.phase === "playing") this.pause();
    });
    window.addEventListener("keyup", (event) => {
      this.keys[event.code] = false;
    });
    document.addEventListener("pointerlockchange", () => {
      if (this.isMobile) return;
      if (document.pointerLockElement !== this.renderer.domElement && this.phase === "playing") {
        this.pause();
      }
    });
    document.addEventListener("mousemove", (event) => this.look(event));
    this.renderer.domElement.addEventListener("click", () => {
      if (this.phase === "playing") {
        if (!this.isMobile) this.shoot();
      } else {
        this.start();
      }
    });
    this.actionButton.addEventListener("click", () => this.start());
    if (this.isMobile) this.bindTouchEvents();
  }

  private setupMobileControls() {
    if (!this.isMobile) return;

    const controls = document.createElement("div");
    controls.className = "mobile-controls hidden";
    this.mobileControls = controls;

    const base = document.createElement("div");
    base.className = "joystick-base";
    const thumb = document.createElement("div");
    thumb.className = "joystick-thumb";
    base.appendChild(thumb);
    this.joystickBase = base;
    this.joystickThumb = thumb;
    controls.appendChild(base);

    const pauseBtn = document.createElement("button");
    pauseBtn.className = "mobile-btn mobile-pause-btn";
    pauseBtn.textContent = "II";
    bindBtn(pauseBtn, () => { if (this.phase === "playing") this.pause(); });
    controls.appendChild(pauseBtn);

    const actionGroup = document.createElement("div");
    actionGroup.className = "mobile-action-group";

    const jumpBtn = document.createElement("button");
    jumpBtn.className = "mobile-btn mobile-jump-btn";
    jumpBtn.textContent = "JUMP";
    bindBtn(jumpBtn, () => this.jump());

    const reloadBtn = document.createElement("button");
    reloadBtn.className = "mobile-btn mobile-reload-btn";
    reloadBtn.textContent = "R";
    bindBtn(reloadBtn, () => this.reload());

    const fireBtn = document.createElement("button");
    fireBtn.className = "mobile-btn mobile-shoot-btn";
    fireBtn.textContent = "FIRE";
    bindBtn(fireBtn, () => { if (this.phase === "playing") this.shoot(); });

    actionGroup.append(jumpBtn, reloadBtn, fireBtn);
    controls.appendChild(actionGroup);

    this.root.appendChild(controls);

    function bindBtn(el: HTMLElement, action: () => void) {
      el.addEventListener("touchstart", (e) => {
        e.stopPropagation();
        e.preventDefault();
        action();
      }, { passive: false });
    }
  }

  private bindTouchEvents() {
    const canvas = this.renderer.domElement;
    canvas.addEventListener("touchstart",  (e) => this.onTouchStart(e),  { passive: false });
    canvas.addEventListener("touchmove",   (e) => this.onTouchMove(e),   { passive: false });
    canvas.addEventListener("touchend",    (e) => this.onTouchEnd(e),    { passive: false });
    canvas.addEventListener("touchcancel", (e) => this.onTouchEnd(e),    { passive: false });
  }

  private onTouchStart(event: TouchEvent) {
    event.preventDefault();
    for (const touch of Array.from(event.changedTouches)) {
      const isLeft = touch.clientX < window.innerWidth / 2;
      if (isLeft && this.joyId === null) {
        this.joyId = touch.identifier;
        this.joyOrigin.x = touch.clientX;
        this.joyOrigin.y = touch.clientY;
        if (this.joystickBase) {
          this.joystickBase.style.left = `${touch.clientX}px`;
          this.joystickBase.style.top  = `${touch.clientY}px`;
          this.joystickBase.classList.add("active");
        }
        this.keys.ShiftLeft = true;
      } else if (!isLeft && this.lookId === null) {
        this.lookId = touch.identifier;
        this.lookLastX = touch.clientX;
        this.lookLastY = touch.clientY;
      }
    }
  }

  private onTouchMove(event: TouchEvent) {
    event.preventDefault();
    for (const touch of Array.from(event.changedTouches)) {
      if (touch.identifier === this.joyId) {
        const dx = touch.clientX - this.joyOrigin.x;
        const dy = touch.clientY - this.joyOrigin.y;
        const len = Math.sqrt(dx * dx + dy * dy);
        if (this.joystickThumb) {
          const clamped = Math.min(len, this.joyRadius);
          const nx = len > 0 ? dx / len : 0;
          const ny = len > 0 ? dy / len : 0;
          this.joystickThumb.style.transform =
            `translate(calc(-50% + ${nx * clamped}px), calc(-50% + ${ny * clamped}px))`;
        }
        if (len > this.joyDeadzone) {
          const nx = dx / len;
          const ny = dy / len;
          this.keys.KeyW = ny < -0.3;
          this.keys.KeyS = ny >  0.3;
          this.keys.KeyA = nx < -0.3;
          this.keys.KeyD = nx >  0.3;
        } else {
          this.keys.KeyW = this.keys.KeyS = this.keys.KeyA = this.keys.KeyD = false;
        }
      } else if (touch.identifier === this.lookId && this.phase === "playing") {
        this.applyLook(
          (touch.clientX - this.lookLastX) * this.touchLookSensitivity,
          (touch.clientY - this.lookLastY) * this.touchLookSensitivity
        );
        this.lookLastX = touch.clientX;
        this.lookLastY = touch.clientY;
      }
    }
  }

  private onTouchEnd(event: TouchEvent) {
    event.preventDefault();
    for (const touch of Array.from(event.changedTouches)) {
      if (touch.identifier === this.joyId) {
        this.joyId = null;
        this.keys.KeyW = this.keys.KeyS = this.keys.KeyA = this.keys.KeyD = false;
        this.keys.ShiftLeft = false;
        this.joystickBase?.classList.remove("active");
        if (this.joystickThumb) {
          this.joystickThumb.style.transform = "translate(-50%, -50%)";
        }
      } else if (touch.identifier === this.lookId) {
        this.lookId = null;
      }
    }
  }

  private createArena() {
    this.createTerrain();

    const assets = this.getForestAssets();
    const trees: ScatterTransform[] = [];
    const deadTrees: ScatterTransform[] = [];
    const rocks: ScatterTransform[] = [];
    const ferns: ScatterTransform[][] = assets.fernGeometries.map(() => []);
    const plants: ScatterTransform[][] = assets.plantGeometries.map(() => []);
    const grass: ScatterTransform[] = [];
    const pebbles: ScatterTransform[] = [];
    const mushrooms: ScatterTransform[] = [];
    const logs: ScatterTransform[] = [];
    const stumps: ScatterTransform[] = [];

    this.addCave(0, 0, rocks);

    const half = this.worldSize / 2;
    this.addFencePerimeter(half);

    // Trees ring the arena edge and dot the interior; roughly 1 in 6 is a bare
    // dead snag. Trunk collision boxes match the old per-mesh trunks.
    for (let i = 0; i < 300; i += 1) {
      const edgeBias = i < 130;
      const angle = i * 2.399;
      const radius = edgeBias ? THREE.MathUtils.randFloat(58, 68) : THREE.MathUtils.randFloat(8, 62);
      const x = Math.cos(angle) * radius + THREE.MathUtils.randFloatSpread(5);
      const z = Math.sin(angle) * radius + THREE.MathUtils.randFloatSpread(5);
      if (Math.hypot(x, z) < 5) continue;
      if (this.isCabinFootprint(x, z, 2.4)) continue;
      if (this.isCaveFootprint(x, z, 2.4)) continue;
      const scale = THREE.MathUtils.randFloat(0.85, 1.35);
      const y = this.getTerrainHeight(x, z);
      const dead = i % 6 === 5;
      (dead ? deadTrees : trees).push({
        x,
        y,
        z,
        rotationY: THREE.MathUtils.randFloat(0, Math.PI * 2),
        scale,
        color: this.scatterShade(0.8, 1.15)
      });
      const trunkRadius = 0.36 * scale;
      this.walls.push({
        box: new THREE.Box3(
          new THREE.Vector3(x - trunkRadius, y, z - trunkRadius),
          new THREE.Vector3(x + trunkRadius, y + 3.4 * scale, z + trunkRadius)
        )
      });
    }

    for (const [x, z, scale] of [
      [-12, -9, 1.4],
      [10, 8, 1.6],
      [1, -14, 1.2],
      [-19, 13, 1.8],
      [18, -15, 1.5],
      [5, 20, 1.7],
      [-4, 9, 1.15],
      [22, 4, 1.35]
    ] as const) {
      if (this.isCaveFootprint(x, z, 1.5)) continue;
      this.pushRock(rocks, x, z, scale, true);
    }
    for (let i = 0; i < 26; i += 1) {
      const angle = i * 2.71 + 0.9;
      const radius = THREE.MathUtils.randFloat(14, 64);
      const x = Math.cos(angle) * radius + THREE.MathUtils.randFloatSpread(6);
      const z = Math.sin(angle) * radius + THREE.MathUtils.randFloatSpread(6);
      if (Math.hypot(x, z) < 6) continue;
      if (this.isCabinFootprint(x, z, 1.5)) continue;
      if (this.isCaveFootprint(x, z, 1.5)) continue;
      this.pushRock(rocks, x, z, THREE.MathUtils.randFloat(0.6, 1.6), true);
    }

    for (const cabin of this.cabins) {
      this.addCabin(cabin.x, cabin.z);
      this.addWeaponPickup(cabin.weapon, cabin.x, cabin.z);
    }

    for (let i = 0; i < 900; i += 1) {
      const angle = i * 2.17;
      const radius = THREE.MathUtils.randFloat(4, 66);
      const x = Math.cos(angle) * radius + THREE.MathUtils.randFloatSpread(5);
      const z = Math.sin(angle) * radius + THREE.MathUtils.randFloatSpread(5);
      if (Math.hypot(x, z) < 4) continue;
      if (this.isCabinFootprint(x, z, 1.1)) continue;
      if (this.isCaveFootprint(x, z, 1.1)) continue;
      const transform: ScatterTransform = {
        x,
        y: this.getTerrainHeight(x, z) + 0.02,
        z,
        rotationY: THREE.MathUtils.randFloat(0, Math.PI * 2),
        color: this.scatterShade(0.75, 1.2)
      };
      if (i % 5 === 0) {
        transform.scale = THREE.MathUtils.randFloat(1.55, 3.2);
        plants[i % plants.length].push(transform);
      } else {
        transform.scale = THREE.MathUtils.randFloat(0.45, 1.45);
        ferns[i % ferns.length].push(transform);
      }
    }

    // Dense low ground cover: thousands of grass tufts plus pebble scatter, all
    // batched into single instanced draws so the count is nearly free.
    const grassCount = Math.round(5200 * this.detailScale);
    for (let i = 0; i < grassCount; i += 1) {
      const x = THREE.MathUtils.randFloatSpread(this.worldSize - 10);
      const z = THREE.MathUtils.randFloatSpread(this.worldSize - 10);
      if (Math.hypot(x, z) < 4) continue;
      if (this.isCabinFootprint(x, z, 0.6)) continue;
      if (this.isCaveFootprint(x, z, 0.6)) continue;
      grass.push({
        x,
        y: this.getTerrainHeight(x, z),
        z,
        rotationY: THREE.MathUtils.randFloat(0, Math.PI * 2),
        scale: THREE.MathUtils.randFloat(0.7, 1.6),
        color: this.scatterShade(0.65, 1.25)
      });
    }
    const pebbleCount = Math.round(620 * this.detailScale);
    for (let i = 0; i < pebbleCount; i += 1) {
      const x = THREE.MathUtils.randFloatSpread(this.worldSize - 12);
      const z = THREE.MathUtils.randFloatSpread(this.worldSize - 12);
      if (this.isCabinFootprint(x, z, 0.4)) continue;
      if (this.isCaveFootprint(x, z, 0.4)) continue;
      pebbles.push({
        x,
        y: this.getTerrainHeight(x, z) + 0.02,
        z,
        rotationY: THREE.MathUtils.randFloat(0, Math.PI * 2),
        scaleX: THREE.MathUtils.randFloat(0.6, 1.8),
        scaleY: THREE.MathUtils.randFloat(0.4, 0.9),
        scaleZ: THREE.MathUtils.randFloat(0.6, 1.8),
        color: this.scatterShade(0.7, 1.25)
      });
    }
    for (let i = 0; i < 150; i += 1) {
      const angle = i * 2.83 + 1.7;
      const radius = THREE.MathUtils.randFloat(6, 64);
      const x = Math.cos(angle) * radius + THREE.MathUtils.randFloatSpread(4);
      const z = Math.sin(angle) * radius + THREE.MathUtils.randFloatSpread(4);
      if (this.isCabinFootprint(x, z, 0.4)) continue;
      if (this.isCaveFootprint(x, z, 0.4)) continue;
      mushrooms.push({
        x,
        y: this.getTerrainHeight(x, z),
        z,
        rotationY: THREE.MathUtils.randFloat(0, Math.PI * 2),
        scale: THREE.MathUtils.randFloat(0.7, 1.7)
      });
    }

    // Fallen logs and stumps: sparse, chunky, and solid (they get collision).
    for (let i = 0; i < 12; i += 1) {
      const angle = i * 2.99 + 0.4;
      const radius = THREE.MathUtils.randFloat(12, 60);
      const x = Math.cos(angle) * radius + THREE.MathUtils.randFloatSpread(6);
      const z = Math.sin(angle) * radius + THREE.MathUtils.randFloatSpread(6);
      if (this.isCabinFootprint(x, z, 2.5)) continue;
      if (this.isCaveFootprint(x, z, 2.5)) continue;
      const rotationY = THREE.MathUtils.randFloat(0, Math.PI * 2);
      const y = this.getTerrainHeight(x, z);
      logs.push({ x, y, z, rotationY, scale: THREE.MathUtils.randFloat(0.85, 1.25), color: this.scatterShade(0.8, 1.1) });
      const hx = Math.abs(Math.cos(rotationY)) * 1.7 + 0.4;
      const hz = Math.abs(Math.sin(rotationY)) * 1.7 + 0.4;
      this.walls.push({
        box: new THREE.Box3(new THREE.Vector3(x - hx, y, z - hz), new THREE.Vector3(x + hx, y + 0.7, z + hz))
      });
    }
    for (let i = 0; i < 18; i += 1) {
      const angle = i * 2.53 + 2.2;
      const radius = THREE.MathUtils.randFloat(9, 62);
      const x = Math.cos(angle) * radius + THREE.MathUtils.randFloatSpread(5);
      const z = Math.sin(angle) * radius + THREE.MathUtils.randFloatSpread(5);
      if (this.isCabinFootprint(x, z, 1.2)) continue;
      if (this.isCaveFootprint(x, z, 1.2)) continue;
      const y = this.getTerrainHeight(x, z);
      const scale = THREE.MathUtils.randFloat(0.8, 1.3);
      stumps.push({ x, y, z, rotationY: THREE.MathUtils.randFloat(0, Math.PI * 2), scale, color: this.scatterShade(0.8, 1.1) });
      this.walls.push({
        box: new THREE.Box3(
          new THREE.Vector3(x - 0.5 * scale, y, z - 0.5 * scale),
          new THREE.Vector3(x + 0.5 * scale, y + 0.68 * scale, z + 0.5 * scale)
        )
      });
    }

    // Dark treeline silhouettes just beyond the fence so the forest reads as
    // continuing past the playable area instead of ending at a wall.
    const silhouettes: ScatterTransform[] = [];
    for (let i = 0; i < 70; i += 1) {
      const theta = (i / 70) * Math.PI * 2 + THREE.MathUtils.randFloatSpread(0.05);
      const radius = THREE.MathUtils.randFloat(80, 102);
      const x = Math.cos(theta) * radius;
      const z = Math.sin(theta) * radius;
      silhouettes.push({
        x,
        y: this.rawTerrainHeight(x, z) - 1.5,
        z,
        scaleX: THREE.MathUtils.randFloat(3, 6.5),
        scaleY: THREE.MathUtils.randFloat(10, 20),
        scaleZ: THREE.MathUtils.randFloat(3, 6.5)
      });
    }

    this.addInstancedScatter(assets.trunkGeometry, assets.barkMaterial, trees, true);
    this.addInstancedScatter(assets.crownGeometry, assets.crownMaterial, trees, true);
    this.addInstancedScatter(assets.deadTreeGeometry, assets.deadWoodMaterial, deadTrees, true);
    this.addInstancedScatter(assets.rockGeometry, assets.rockMaterial, rocks, true);
    assets.fernGeometries.forEach((geometry, index) => this.addInstancedScatter(geometry, assets.fernMaterial, ferns[index]));
    assets.plantGeometries.forEach((geometry, index) => this.addInstancedScatter(geometry, assets.plantMaterial, plants[index]));
    this.addInstancedScatter(assets.grassGeometry, assets.grassMaterial, grass);
    this.addInstancedScatter(assets.pebbleGeometry, assets.pebbleMaterial, pebbles);
    this.addInstancedScatter(assets.mushroomStemGeometry, assets.mushroomStemMaterial, mushrooms);
    this.addInstancedScatter(assets.mushroomCapGeometry, assets.mushroomCapMaterial, mushrooms);
    this.addInstancedScatter(assets.logGeometry, assets.deadWoodMaterial, logs, true);
    this.addInstancedScatter(assets.stumpGeometry, assets.deadWoodMaterial, stumps, true);
    this.addInstancedScatter(assets.silhouetteGeometry, assets.silhouetteMaterial, silhouettes, false, false);

    this.createFireflies();

    for (const [x, z] of [
      [-22, 11],
      [20, -10],
      [-8, -23],
      [9, 22],
      [0, -28]
    ] as const) {
      if (this.isCaveFootprint(x, z, 0)) continue;
      const y = this.getTerrainHeight(x, z);
      const light = new THREE.PointLight(0xb7d78d, 0.9, 12);
      light.position.set(x, y + 2.7, z);
      this.addToWorld(light);
    }

    this.addPickup("health", -54, 24, 28);
    this.addPickup("ammo", 54, -26, 36);
    this.addPickup("health", 31, 52, 22);
    this.addPickup("ammo", -38, -58, 42);
  }

  // Random neutral brightness multiplier used as a per-instance tint.
  private scatterShade(min: number, max: number) {
    return new THREE.Color().setScalar(THREE.MathUtils.randFloat(min, max));
  }

  private pushRock(rocks: ScatterTransform[], x: number, z: number, scale: number, collides: boolean, color?: THREE.Color) {
    const y = this.getTerrainHeight(x, z);
    rocks.push({
      x,
      y: y + scale * 0.55,
      z,
      rotationX: THREE.MathUtils.randFloat(0, 0.3),
      rotationY: THREE.MathUtils.randFloat(0, Math.PI),
      rotationZ: THREE.MathUtils.randFloat(0, 0.25),
      scaleX: 1.25 * scale,
      scaleY: 0.72 * scale,
      scaleZ: 0.95 * scale,
      color: color ?? this.scatterShade(0.75, 1.2)
    });
    if (collides) {
      this.walls.push({
        box: new THREE.Box3(
          new THREE.Vector3(x - 1.2 * scale, y, z - 1.05 * scale),
          new THREE.Vector3(x + 1.2 * scale, y + 1.25 * scale, z + 1.05 * scale)
        )
      });
    }
  }

  // Builds one InstancedMesh from a list of placements. Geometry and material
  // must come from a persistent asset bundle (they are shared across rebuilds
  // and never disposed); the InstancedMesh itself lives in worldGroup and is
  // torn down by clearWorld.
  private addInstancedScatter(
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    transforms: ScatterTransform[],
    castShadow = false,
    receiveShadow = true
  ) {
    if (transforms.length === 0) return;
    const mesh = new THREE.InstancedMesh(geometry, material, transforms.length);
    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    const euler = new THREE.Euler();
    const scale = new THREE.Vector3();
    for (let i = 0; i < transforms.length; i += 1) {
      const t = transforms[i];
      position.set(t.x, t.y, t.z);
      euler.set(t.rotationX ?? 0, t.rotationY ?? 0, t.rotationZ ?? 0);
      quaternion.setFromEuler(euler);
      const uniform = t.scale ?? 1;
      scale.set(t.scaleX ?? uniform, t.scaleY ?? uniform, t.scaleZ ?? uniform);
      matrix.compose(position, quaternion, scale);
      mesh.setMatrixAt(i, matrix);
      if (t.color) mesh.setColorAt(i, t.color);
    }
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    this.addToWorld(mesh);
  }

  private persist<T extends THREE.BufferGeometry | THREE.Material | THREE.Texture>(resource: T): T {
    this.persistentResources.add(resource);
    return resource;
  }

  private getForestAssets() {
    if (!this.forestAssets) this.forestAssets = this.buildForestAssets();
    return this.forestAssets;
  }

  // Geometry/material bundle for every instanced forest scatter type. Built
  // once and persisted: rebuilding the forest after a city run reuses it.
  private buildForestAssets() {
    const trunkGeometry = new THREE.CylinderGeometry(0.245, 0.34, 3.2, 8).translate(0, 1.6, 0);
    const crownParts: THREE.BufferGeometry[] = [];
    for (let layer = 0; layer < 3; layer += 1) {
      crownParts.push(
        new THREE.ConeGeometry(1.35 - layer * 0.22, 2.1 - layer * 0.2, 9).translate(0, 3.2 + layer * 0.9, 0)
      );
    }
    const crownGeometry = mergeGeometries(crownParts);

    const deadParts: THREE.BufferGeometry[] = [new THREE.CylinderGeometry(0.14, 0.3, 4.6, 7).translate(0, 2.3, 0)];
    for (const [tilt, spin, height, length] of [
      [0.85, 0.4, 2.9, 1.5],
      [-0.95, 2.4, 3.5, 1.3],
      [0.7, 4.4, 2.2, 1.1]
    ] as const) {
      const branch = new THREE.CylinderGeometry(0.03, 0.08, length, 5).translate(0, length / 2, 0);
      branch.rotateZ(tilt);
      branch.rotateY(spin);
      branch.translate(0, height, 0);
      deadParts.push(branch);
    }
    const deadTreeGeometry = mergeGeometries(deadParts);

    const bladeShape = new THREE.Shape();
    bladeShape.moveTo(0, 0);
    bladeShape.quadraticCurveTo(0.16, 0.22, 0.07, 0.62);
    bladeShape.quadraticCurveTo(0, 0.78, -0.07, 0.62);
    bladeShape.quadraticCurveTo(-0.16, 0.22, 0, 0);
    const fernGeometries: THREE.BufferGeometry[] = [];
    for (let variant = 0; variant < 4; variant += 1) {
      const parts: THREE.BufferGeometry[] = [];
      for (let i = 0; i < 9; i += 1) {
        const blade = new THREE.ShapeGeometry(bladeShape);
        blade.rotateX(THREE.MathUtils.degToRad(-52 - (i % 3) * 6));
        blade.rotateZ(THREE.MathUtils.degToRad(THREE.MathUtils.randFloatSpread(10)));
        blade.translate(0, 0, 0.12);
        blade.rotateY((i / 9) * Math.PI * 2 + THREE.MathUtils.randFloatSpread(0.18));
        parts.push(blade);
      }
      parts.push(new THREE.CylinderGeometry(0.025, 0.055, 0.2, 6).translate(0, 0.09, 0));
      fernGeometries.push(this.persist(mergeGeometries(parts)));
    }

    const leafShape = new THREE.Shape();
    leafShape.moveTo(0, 0);
    leafShape.quadraticCurveTo(0.38, 0.32, 0.16, 1.18);
    leafShape.quadraticCurveTo(0, 1.48, -0.16, 1.18);
    leafShape.quadraticCurveTo(-0.38, 0.32, 0, 0);
    const plantGeometries: THREE.BufferGeometry[] = [];
    for (let variant = 0; variant < 3; variant += 1) {
      const parts: THREE.BufferGeometry[] = [new THREE.CylinderGeometry(0.035, 0.06, 1.15, 6).translate(0, 0.58, 0)];
      for (let i = 0; i < 7; i += 1) {
        const leaf = new THREE.ShapeGeometry(leafShape);
        leaf.rotateX(THREE.MathUtils.degToRad(-36 - (i % 3) * 8));
        leaf.rotateZ(THREE.MathUtils.degToRad(THREE.MathUtils.randFloatSpread(12)));
        leaf.translate(0, 0.35, 0.22);
        leaf.rotateY((i / 7) * Math.PI * 2);
        parts.push(leaf);
      }
      plantGeometries.push(this.persist(mergeGeometries(parts)));
    }

    const grassBlade = new THREE.PlaneGeometry(0.62, 0.68).translate(0, 0.32, 0);
    const grassCross = grassBlade.clone().rotateY(Math.PI / 2);
    const grassGeometry = mergeGeometries([grassBlade, grassCross]);

    return {
      trunkGeometry: this.persist(trunkGeometry),
      crownGeometry: this.persist(crownGeometry),
      deadTreeGeometry: this.persist(deadTreeGeometry),
      fernGeometries,
      plantGeometries,
      rockGeometry: this.persist(new THREE.DodecahedronGeometry(1, 0)),
      grassGeometry: this.persist(grassGeometry),
      pebbleGeometry: this.persist(new THREE.IcosahedronGeometry(0.09, 0)),
      mushroomStemGeometry: this.persist(new THREE.CylinderGeometry(0.028, 0.05, 0.17, 6).translate(0, 0.085, 0)),
      mushroomCapGeometry: this.persist(new THREE.ConeGeometry(0.1, 0.1, 8).translate(0, 0.21, 0)),
      logGeometry: this.persist(new THREE.CylinderGeometry(0.32, 0.38, 3.4, 9).rotateZ(Math.PI / 2).translate(0, 0.32, 0)),
      stumpGeometry: this.persist(new THREE.CylinderGeometry(0.42, 0.52, 0.65, 9).translate(0, 0.32, 0)),
      silhouetteGeometry: this.persist(new THREE.ConeGeometry(1, 1, 7).translate(0, 0.5, 0)),
      postGeometry: this.persist(new THREE.BoxGeometry(0.42, 2.8, 0.42)),
      railGeometry: this.persist(new THREE.BoxGeometry(6, 0.18, 0.22)),
      woodMaterial: this.persist(new THREE.MeshStandardMaterial({ color: 0x6b4429, roughness: 0.82 })),
      barkMaterial: this.persist(new THREE.MeshStandardMaterial({ color: 0x5a3a26, roughness: 0.9 })),
      crownMaterial: this.persist(new THREE.MeshStandardMaterial({ color: 0x2f5b38, roughness: 0.82 })),
      deadWoodMaterial: this.persist(new THREE.MeshStandardMaterial({ color: 0x4e4034, roughness: 0.92 })),
      fernMaterial: this.persist(
        new THREE.MeshStandardMaterial({
          color: 0x5f9a5b,
          emissive: 0x142e17,
          emissiveIntensity: 0.24,
          roughness: 0.88,
          metalness: 0.01,
          side: THREE.DoubleSide
        })
      ),
      plantMaterial: this.persist(
        new THREE.MeshStandardMaterial({
          color: 0x4f8b4d,
          emissive: 0x122a14,
          emissiveIntensity: 0.22,
          roughness: 0.9,
          metalness: 0,
          side: THREE.DoubleSide
        })
      ),
      rockMaterial: this.persist(new THREE.MeshStandardMaterial({ color: 0x4b514e, roughness: 0.94, metalness: 0.04 })),
      grassMaterial: this.persist(
        new THREE.MeshStandardMaterial({
          map: this.persist(this.createGrassTuftTexture()),
          alphaTest: 0.4,
          side: THREE.DoubleSide,
          roughness: 0.95,
          metalness: 0
        })
      ),
      pebbleMaterial: this.persist(new THREE.MeshStandardMaterial({ color: 0x585d57, roughness: 0.95, metalness: 0.02 })),
      mushroomStemMaterial: this.persist(new THREE.MeshStandardMaterial({ color: 0xcfc9b4, roughness: 0.85 })),
      mushroomCapMaterial: this.persist(
        new THREE.MeshStandardMaterial({
          color: 0x9fd7b0,
          emissive: 0x2e5d43,
          emissiveIntensity: 0.55,
          roughness: 0.7
        })
      ),
      silhouetteMaterial: this.persist(new THREE.MeshBasicMaterial({ color: 0x0b120d }))
    };
  }

  private createGrassTuftTexture() {
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 64;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not create grass tuft texture");
    context.clearRect(0, 0, 64, 64);
    for (let i = 0; i < 15; i += 1) {
      const baseX = 8 + Math.random() * 48;
      const tipX = baseX + THREE.MathUtils.randFloatSpread(22);
      const tipY = Math.random() * 22;
      const hue = 88 + Math.random() * 32;
      context.strokeStyle = `hsl(${hue}, ${38 + Math.random() * 28}%, ${22 + Math.random() * 22}%)`;
      context.lineWidth = 1.6 + Math.random() * 1.8;
      context.beginPath();
      context.moveTo(baseX, 64);
      context.quadraticCurveTo((baseX + tipX) / 2 + THREE.MathUtils.randFloatSpread(6), 34, tipX, tipY);
      context.stroke();
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  }

  private createFireflies() {
    const count = Math.round(120 * this.detailScale);
    const base = new Float32Array(count * 3);
    for (let i = 0; i < count; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const radius = THREE.MathUtils.randFloat(6, 64);
      const x = Math.cos(angle) * radius;
      const z = Math.sin(angle) * radius;
      base[i * 3] = x;
      base[i * 3 + 1] = this.getTerrainHeight(x, z) + THREE.MathUtils.randFloat(0.6, 2.6);
      base[i * 3 + 2] = z;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(base.slice(), 3));
    const material = this.persist(
      new THREE.PointsMaterial({
        color: 0xd8ffa0,
        size: 0.14,
        sizeAttenuation: true,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    );
    const fireflies = new THREE.Points(geometry, material);
    this.addToWorld(fireflies);
    this.fireflies = fireflies;
    this.fireflyBase = base;
  }

  private updateFireflies() {
    if (!this.fireflies || !this.fireflyBase) return;
    const attribute = this.fireflies.geometry.getAttribute("position") as THREE.BufferAttribute;
    const positions = attribute.array as Float32Array;
    const time = performance.now() * 0.001;
    for (let i = 0; i < positions.length; i += 3) {
      positions[i] = this.fireflyBase[i] + Math.sin(time * 0.7 + i) * 0.9;
      positions[i + 1] = this.fireflyBase[i + 1] + Math.sin(time * 1.1 + i * 1.7) * 0.35;
      positions[i + 2] = this.fireflyBase[i + 2] + Math.cos(time * 0.6 + i * 0.9) * 0.9;
    }
    attribute.needsUpdate = true;
  }

  // One-way transition at the start of wave 4: tear down the forest and drop the
  // player into the city. Wave-4 enemies (spawned just after this in updateWave)
  // then appear on the city streets via the swapped spawn points and flat terrain.
  private enterCity() {
    this.clearEnemies();
    this.clearParticles();
    this.clearRockets();
    this.clearGrenades();
    this.clearSparkPellets();
    this.clearFirePatches();
    this.clearFlameProjectiles();
    this.clearScorches();

    this.currentWorld = "city";
    this.clearWorld();
    this.scene.background = new THREE.Color(0x10141c);
    this.scene.fog = new THREE.FogExp2(0x10141c, 0.022);
    this.buildCityWorld();
    this.spawnPoints = this.citySpawnPoints;

    this.camera.position.set(0, this.getTerrainHeight(0, 0) + this.playerEyeHeight, 0);
    this.verticalVelocity = 0;
    this.grounded = true;
  }

  // Builds the wave-4 "next world": a flat Manhattan-like grid of building blocks
  // separated by streets, ringed by tall skyscrapers, with abandoned cars and
  // street furniture. The ground is flat (getTerrainHeight returns 0 while
  // currentWorld === "city").
  private buildCityWorld() {
    const half = this.worldSize / 2;
    const assets = this.getCityAssets();

    // Asphalt ground plane.
    const asphalt = new THREE.Mesh(new THREE.PlaneGeometry(this.worldSize, this.worldSize), assets.asphaltMaterial);
    asphalt.rotation.x = -Math.PI / 2;
    asphalt.receiveShadow = true;
    this.addToWorld(asphalt);

    const sidewalks: ScatterTransform[] = [];
    const waterTowers: ScatterTransform[] = [];
    const acUnits: ScatterTransform[] = [];
    const antennas: ScatterTransform[] = [];

    const addBuilding = (cx: number, cz: number, width: number, height: number, depth: number, material: THREE.Material) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
      mesh.position.set(cx, height / 2, cz);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.addToWorld(mesh);
      this.walls.push({ box: new THREE.Box3().setFromObject(mesh) });
    };

    // Street grid: building blocks centered at ±12/±36/±60 with ~14-wide
    // footprints, leaving ~10-wide streets along every multiple of 24.
    const blockCenters = [-60, -36, -12, 12, 36, 60];
    for (let xi = 0; xi < blockCenters.length; xi += 1) {
      for (let zi = 0; zi < blockCenters.length; zi += 1) {
        const cx = blockCenters[xi];
        const cz = blockCenters[zi];
        const pseudo = Math.sin(cx * 12.9898 + cz * 78.233) * 43758.5453;
        const rand = pseudo - Math.floor(pseudo);
        const height = 9 + rand * 14;
        const footprint = 13 + ((xi + zi) % 2) * 1.5;
        addBuilding(cx, cz, footprint, height, footprint, assets.facadeMaterials[(xi * 7 + zi * 3) % assets.facadeMaterials.length]);

        // Low sidewalk apron hugging the block. Visual only — no collision
        // entry, so movement can never catch or jitter on the 9 cm step.
        sidewalks.push({ x: cx, y: 0, z: cz, scaleX: footprint + 2.8, scaleZ: footprint + 2.8 });

        // Rooftop furniture, deterministic per block so rebuilds look the same.
        if (rand > 0.45) {
          waterTowers.push({
            x: cx + (rand - 0.5) * 6,
            y: height,
            z: cz - (rand - 0.5) * 5,
            rotationY: rand * Math.PI * 2,
            scale: 0.8 + rand * 0.35
          });
        }
        acUnits.push({ x: cx - 3 + rand * 6, y: height, z: cz + 2 - rand * 5, rotationY: rand * 3 });
        if (rand < 0.6) {
          acUnits.push({ x: cx + 4 - rand * 7, y: height, z: cz - 3 + rand * 4, rotationY: rand * 5 });
        }
        if (rand > 0.5) {
          antennas.push({ x: cx + (rand - 0.5) * 8, y: height, z: cz + (rand - 0.5) * 8 });
        }
      }
    }

    // Perimeter skyscrapers ringing the grid, plus invisible boundary walls so the
    // player is reliably contained (the towers themselves leave small gaps).
    const towerMaterial = assets.facadeMaterials[0];
    for (let p = -half + 12; p <= half - 12; p += 24) {
      const towerHeight = 34 + ((Math.abs(p) / 12) % 3) * 9;
      addBuilding(p, -half + 6, 18, towerHeight, 11, towerMaterial);
      addBuilding(p, half - 6, 18, towerHeight, 11, towerMaterial);
      addBuilding(-half + 6, p, 11, towerHeight, 18, towerMaterial);
      addBuilding(half - 6, p, 11, towerHeight, 18, towerMaterial);
    }
    this.addWall(0, 30, -half, this.worldSize, 60, 1, false);
    this.addWall(0, 30, half, this.worldSize, 60, 1, false);
    this.addWall(-half, 30, 0, 1, 60, this.worldSize, false);
    this.addWall(half, 30, 0, 1, 60, this.worldSize, false);

    // Distant skyline silhouettes beyond the perimeter so the city reads as
    // endless instead of stopping at the ring of towers.
    for (let i = 0; i < 12; i += 1) {
      const theta = (i / 12) * Math.PI * 2 + 0.26;
      const radius = 100 + (i % 3) * 12;
      const width = 34 + (i % 4) * 9;
      const height = 34 + ((i * 7) % 5) * 9;
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(width, height), assets.skylineMaterial);
      plane.position.set(Math.cos(theta) * radius, height / 2 - 2, Math.sin(theta) * radius);
      plane.lookAt(0, plane.position.y, 0);
      this.addToWorld(plane);
    }

    // Abandoned cars left on the streets as cover; a few are burnt out.
    this.addCar(-24, 12, 0.2);
    this.addCar(24, -36, Math.PI / 2 + 0.1);
    this.addCar(0, 36, -0.3);
    this.addCar(48, 0, Math.PI / 2);
    this.addCar(-48, -24, 0.05);
    this.addCar(0, -12, Math.PI);
    this.addCar(24, 44, Math.PI / 2 - 0.15, true);
    this.addCar(-24, -30, -0.08, true);
    this.addCar(-4, 48, Math.PI / 2 + 0.3);
    this.addCar(44, -24, 0.7, true);

    // Street furniture along the sidewalk lines (all instanced batches).
    const lamps: ScatterTransform[] = [];
    const lampHeads: ScatterTransform[] = [];
    for (const gx of [-48, -24, 0, 24, 48]) {
      for (const gz of [-48, -24, 0, 24, 48]) {
        if ((gx + gz) % 48 !== 0) continue;
        const x = gx + 3.9;
        const z = gz + 3.9;
        const rotationY = ((gx + gz) / 24) * 1.7;
        lamps.push({ x, y: 0, z, rotationY });
        lampHeads.push({ x: x + Math.sin(rotationY + Math.PI / 2) * 0.62, y: 5.42, z: z + Math.cos(rotationY + Math.PI / 2) * 0.62, rotationY });
      }
    }
    this.addInstancedScatter(assets.lampPoleGeometry, assets.lampPoleMaterial, lamps, true);
    this.addInstancedScatter(assets.lampHeadGeometry, assets.lampHeadMaterial, lampHeads, false, false);

    const hydrants: ScatterTransform[] = [];
    const trashBags: ScatterTransform[] = [];
    const papers: ScatterTransform[] = [];
    for (let i = 0; i < 10; i += 1) {
      const cx = blockCenters[(i * 5) % blockCenters.length];
      const cz = blockCenters[(i * 3 + 1) % blockCenters.length];
      const offset = 8.6;
      hydrants.push({
        x: cx + (i % 2 === 0 ? offset : -offset),
        y: 0,
        z: cz + (i % 3 === 0 ? offset : -offset) * 0.2,
        rotationY: i * 1.3
      });
    }
    const trashCount = Math.round(38 * this.detailScale);
    for (let i = 0; i < trashCount; i += 1) {
      const position = this.randomStreetPosition(i * 37.7);
      trashBags.push({
        x: position.x,
        y: 0,
        z: position.z,
        rotationY: i * 2.4,
        scaleX: THREE.MathUtils.randFloat(0.75, 1.3),
        scaleY: THREE.MathUtils.randFloat(0.6, 1.05),
        scaleZ: THREE.MathUtils.randFloat(0.75, 1.3),
        color: this.scatterShade(0.7, 1.2)
      });
    }
    const paperCount = Math.round(80 * this.detailScale);
    for (let i = 0; i < paperCount; i += 1) {
      const position = this.randomStreetPosition(i * 91.3 + 11);
      papers.push({
        x: position.x,
        y: 0.02 + (i % 4) * 0.005,
        z: position.z,
        rotationY: i * 1.9,
        scale: THREE.MathUtils.randFloat(0.7, 1.4),
        color: this.scatterShade(0.7, 1.1)
      });
    }
    this.addInstancedScatter(assets.hydrantGeometry, assets.hydrantMaterial, hydrants, true);
    this.addInstancedScatter(assets.trashBagGeometry, assets.trashBagMaterial, trashBags);
    this.addInstancedScatter(assets.paperGeometry, assets.paperMaterial, papers, false, false);

    // Dumpsters are solid cover, so they also get collision boxes.
    const dumpsters: ScatterTransform[] = [];
    for (const [x, z, rotationY] of [
      [12, -20.2, 0],
      [-36, 20.2, 0],
      [60, 20.2, 0.06],
      [-20.2, -60, Math.PI / 2],
      [20.2, 36, Math.PI / 2],
      [-60, -20.2, -0.04]
    ] as const) {
      dumpsters.push({ x, y: 0, z, rotationY });
      const along = Math.abs(Math.cos(rotationY)) > 0.5 ? [1.2, 0.68] : [0.68, 1.2];
      this.walls.push({
        box: new THREE.Box3(
          new THREE.Vector3(x - along[0], 0, z - along[1]),
          new THREE.Vector3(x + along[0], 1.35, z + along[1])
        )
      });
    }
    this.addInstancedScatter(assets.dumpsterGeometry, assets.dumpsterMaterial, dumpsters, true);

    this.addInstancedScatter(assets.sidewalkGeometry, assets.concreteMaterial, sidewalks);
    this.addInstancedScatter(assets.waterTowerGeometry, assets.roofPropMaterial, waterTowers);
    this.addInstancedScatter(assets.acGeometry, assets.roofPropMaterial, acUnits);
    this.addInstancedScatter(assets.antennaGeometry, assets.roofPropMaterial, antennas);

    // Cold street-lamp glow along the central avenues (real lights are capped;
    // the other lamp heads glow with emissive material only).
    for (const [x, z] of [
      [0, -24],
      [0, 24],
      [-24, 0],
      [24, 0],
      [0, 0]
    ] as const) {
      const light = new THREE.PointLight(0xaec4ff, 0.9, 26);
      light.position.set(x + 3.9, 5.8, z + 3.9);
      this.addToWorld(light);
    }

    // Supplies on the streets (no weapon pickups: the player keeps their weapon).
    this.addPickup("health", 0, -24, 28);
    this.addPickup("ammo", 24, 24, 36);
    this.addPickup("ammo", -24, -48, 36);
    this.addPickup("health", -48, 48, 28);
  }

  // Deterministic pseudo-random point that lies on a street (near a multiple-of-24
  // line) and not inside a block or the perimeter towers.
  private randomStreetPosition(seed: number) {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const pseudoA = Math.sin(seed * 12.9898 + attempt * 78.233) * 43758.5453;
      const pseudoB = Math.sin(seed * 39.3468 + attempt * 11.135) * 24634.6345;
      const a = (pseudoA - Math.floor(pseudoA)) * 96 - 48;
      const street = Math.round(((pseudoB - Math.floor(pseudoB)) * 5 - 2)) * 24;
      const lateral = ((pseudoB * 7) % 1) * 7 - 3.5;
      const x = attempt % 2 === 0 ? a : street + lateral;
      const z = attempt % 2 === 0 ? street + lateral : a;
      if (Math.abs(x) < 62 && Math.abs(z) < 62) return { x, z };
    }
    return { x: 0, z: -24 };
  }

  private getCityAssets() {
    if (!this.cityAssets) this.cityAssets = this.buildCityAssets();
    return this.cityAssets;
  }

  // Persistent geometry/material bundle for the city; built on first transition
  // and reused for every later rebuild.
  private buildCityAssets() {
    const facadeTints = [0x3a4654, 0x434c52, 0x2f3a47, 0x40474e, 0x35414d, 0x2c3640];
    const facadeMaterials = facadeTints.map((tint) =>
      this.persist(
        new THREE.MeshStandardMaterial({
          map: this.persist(this.createBuildingTexture(tint)),
          color: 0xffffff,
          roughness: 0.78,
          metalness: 0.12
        })
      )
    );

    const waterTowerParts: THREE.BufferGeometry[] = [
      new THREE.CylinderGeometry(0.9, 0.9, 1.5, 10).translate(0, 2.05, 0),
      new THREE.ConeGeometry(0.98, 0.55, 10).translate(0, 3.05, 0)
    ];
    for (const [lx, lz] of [
      [0.55, 0.55],
      [-0.55, 0.55],
      [0.55, -0.55],
      [-0.55, -0.55]
    ] as const) {
      waterTowerParts.push(new THREE.CylinderGeometry(0.06, 0.08, 1.35, 6).translate(lx, 0.65, lz));
    }

    const lampPoleParts = [
      new THREE.CylinderGeometry(0.05, 0.09, 5.5, 7).translate(0, 2.75, 0),
      new THREE.CylinderGeometry(0.04, 0.04, 1.1, 6).rotateX(Math.PI / 2).translate(0, 5.42, 0.42)
    ];

    const hydrantParts = [
      new THREE.CylinderGeometry(0.15, 0.19, 0.52, 8).translate(0, 0.26, 0),
      new THREE.SphereGeometry(0.14, 8, 6).translate(0, 0.55, 0),
      new THREE.CylinderGeometry(0.05, 0.05, 0.42, 6).rotateZ(Math.PI / 2).translate(0, 0.38, 0)
    ];

    const dumpsterParts = [
      new THREE.BoxGeometry(2.2, 1.1, 1.15).translate(0, 0.58, 0),
      new THREE.BoxGeometry(2.26, 0.09, 1.21).translate(0, 1.17, 0),
      new THREE.BoxGeometry(0.18, 0.3, 0.9).translate(-1.19, 0.42, 0),
      new THREE.BoxGeometry(0.18, 0.3, 0.9).translate(1.19, 0.42, 0)
    ];

    return {
      asphaltMaterial: this.persist(
        new THREE.MeshStandardMaterial({
          map: this.persist(this.createAsphaltTexture()),
          color: 0xffffff,
          roughness: 0.95,
          metalness: 0.02
        })
      ),
      facadeMaterials,
      skylineMaterial: this.persist(
        new THREE.MeshBasicMaterial({ map: this.persist(this.createSkylineTexture()), fog: false, side: THREE.DoubleSide })
      ),
      sidewalkGeometry: this.persist(new THREE.BoxGeometry(1, 0.09, 1).translate(0, 0.045, 0)),
      concreteMaterial: this.persist(new THREE.MeshStandardMaterial({ color: 0x4d5257, roughness: 0.92, metalness: 0.03 })),
      waterTowerGeometry: this.persist(mergeGeometries(waterTowerParts)),
      acGeometry: this.persist(new THREE.BoxGeometry(1.15, 0.6, 0.9).translate(0, 0.3, 0)),
      antennaGeometry: this.persist(new THREE.CylinderGeometry(0.025, 0.05, 3.6, 5).translate(0, 1.8, 0)),
      roofPropMaterial: this.persist(new THREE.MeshStandardMaterial({ color: 0x39404a, roughness: 0.75, metalness: 0.35 })),
      lampPoleGeometry: this.persist(mergeGeometries(lampPoleParts)),
      lampPoleMaterial: this.persist(new THREE.MeshStandardMaterial({ color: 0x23272b, roughness: 0.6, metalness: 0.5 })),
      lampHeadGeometry: this.persist(new THREE.BoxGeometry(0.42, 0.13, 0.2)),
      lampHeadMaterial: this.persist(
        new THREE.MeshStandardMaterial({ color: 0xdfe9ff, emissive: 0xaec4ff, emissiveIntensity: 1.6, roughness: 0.4 })
      ),
      hydrantGeometry: this.persist(mergeGeometries(hydrantParts)),
      hydrantMaterial: this.persist(new THREE.MeshStandardMaterial({ color: 0x8a2b23, roughness: 0.62, metalness: 0.25 })),
      dumpsterGeometry: this.persist(mergeGeometries(dumpsterParts)),
      dumpsterMaterial: this.persist(new THREE.MeshStandardMaterial({ color: 0x2f4d3a, roughness: 0.7, metalness: 0.3 })),
      trashBagGeometry: this.persist(new THREE.SphereGeometry(0.34, 7, 6).translate(0, 0.28, 0)),
      trashBagMaterial: this.persist(new THREE.MeshStandardMaterial({ color: 0x17191c, roughness: 0.45, metalness: 0.08 })),
      paperGeometry: this.persist(new THREE.PlaneGeometry(0.28, 0.36).rotateX(-Math.PI / 2)),
      paperMaterial: this.persist(new THREE.MeshStandardMaterial({ color: 0xb9b4a4, roughness: 0.9, side: THREE.DoubleSide })),
      carBodyGeometry: this.persist(new THREE.BoxGeometry(2.0, 0.7, 4.2)),
      carCabinGeometry: this.persist(new THREE.BoxGeometry(1.8, 0.7, 2.2)),
      carWheelGeometry: this.persist(new THREE.CylinderGeometry(0.42, 0.42, 0.34, 12)),
      carBodyMaterials: [0x6b2b2b, 0x2b3b6b, 0x4a4a4a, 0x5a5440].map((color) =>
        this.persist(new THREE.MeshStandardMaterial({ color, roughness: 0.7, metalness: 0.35 }))
      ),
      carWreckMaterial: this.persist(new THREE.MeshStandardMaterial({ color: 0x1c1a18, roughness: 0.95, metalness: 0.12 })),
      carCabinMaterial: this.persist(new THREE.MeshStandardMaterial({ color: 0x20242a, roughness: 0.4, metalness: 0.5 })),
      carTireMaterial: this.persist(new THREE.MeshStandardMaterial({ color: 0x111315, roughness: 0.95, metalness: 0.02 }))
    };
  }

  private createSkylineTexture() {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 128;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not create skyline texture");
    context.fillStyle = "#05070b";
    context.fillRect(0, 0, canvas.width, canvas.height);
    let x = 0;
    while (x < canvas.width) {
      const width = 18 + Math.random() * 40;
      const height = 34 + Math.random() * 88;
      context.fillStyle = Math.random() < 0.5 ? "#0b0f16" : "#0e131c";
      context.fillRect(x, canvas.height - height, width, height);
      // Sparse lit windows on each silhouette.
      const windows = Math.floor(width * height * 0.004);
      for (let w = 0; w < windows; w += 1) {
        context.fillStyle = Math.random() < 0.8 ? "rgba(255, 226, 158, 0.75)" : "rgba(174, 196, 255, 0.7)";
        context.fillRect(
          x + 2 + Math.random() * (width - 5),
          canvas.height - height + 2 + Math.random() * (height - 6),
          1.6,
          2.2
        );
      }
      x += width + 2 + Math.random() * 6;
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  }

  private addCar(x: number, z: number, rotation: number, wrecked = false) {
    const assets = this.getCityAssets();
    const group = new THREE.Group();
    const pseudo = Math.abs(Math.sin(x * 91.7 + z * 13.3));
    const bodyMaterial = wrecked
      ? assets.carWreckMaterial
      : assets.carBodyMaterials[Math.floor(pseudo * assets.carBodyMaterials.length) % assets.carBodyMaterials.length];

    const body = new THREE.Mesh(assets.carBodyGeometry, bodyMaterial);
    body.position.y = wrecked ? 0.62 : 0.75;
    if (wrecked) body.scale.y = 0.78;
    body.castShadow = true;
    body.receiveShadow = true;
    group.add(body);

    const cabin = new THREE.Mesh(assets.carCabinGeometry, wrecked ? assets.carWreckMaterial : assets.carCabinMaterial);
    cabin.position.set(0, wrecked ? 1.1 : 1.35, -0.2);
    if (wrecked) cabin.scale.set(0.95, 0.72, 0.95);
    cabin.castShadow = true;
    group.add(cabin);

    for (const [wx, wz] of [
      [0.95, 1.4],
      [-0.95, 1.4],
      [0.95, -1.4],
      [-0.95, -1.4]
    ] as const) {
      // Burnt-out cars sit low with one wheel gone.
      if (wrecked && wx > 0 && wz > 0) continue;
      const wheel = new THREE.Mesh(assets.carWheelGeometry, assets.carTireMaterial);
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(wx, 0.42, wz);
      group.add(wheel);
    }

    if (wrecked) group.rotation.z = 0.045;
    group.position.set(x, 0, z);
    group.rotation.y = rotation;
    group.updateWorldMatrix(true, true);
    this.addToWorld(group);
    this.walls.push({ box: new THREE.Box3().setFromObject(group) });
  }

  // One 24 m street tile. Street centerlines run along the tile edges (the
  // world's streets sit on multiples of 24), so markings are drawn against the
  // edges: lane dashes on the centerlines, zebra crossings and gutters where
  // the streets meet the blocks, and grime mid-street.
  private createAsphaltTexture() {
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 256;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not create asphalt texture");
    const size = canvas.width;
    context.fillStyle = "#222428";
    context.fillRect(0, 0, size, size);
    for (let i = 0; i < 5200; i += 1) {
      const shade = 24 + Math.floor(Math.random() * 22);
      context.fillStyle = `rgb(${shade}, ${shade + 2}, ${shade + 4})`;
      context.fillRect(Math.random() * size, Math.random() * size, 1.5, 1.5);
    }

    // Cracks wandering across the surface.
    context.strokeStyle = "rgba(12, 13, 15, 0.55)";
    context.lineWidth = 1.2;
    for (let i = 0; i < 9; i += 1) {
      let cx = Math.random() * size;
      let cy = Math.random() * size;
      context.beginPath();
      context.moveTo(cx, cy);
      for (let s = 0; s < 6; s += 1) {
        cx += THREE.MathUtils.randFloatSpread(26);
        cy += THREE.MathUtils.randFloatSpread(26);
        context.lineTo(cx, cy);
      }
      context.stroke();
    }

    // Street band is |coord| < ~53px from a tile edge; blocks fill 53..203.
    // Gutter grime along the curbs.
    context.fillStyle = "rgba(10, 11, 13, 0.5)";
    for (const c of [49, 203]) {
      context.fillRect(c, 0, 4, size);
      context.fillRect(0, c, size, 4);
    }

    const wrapRect = (x: number, y: number, w: number, h: number) => {
      for (const ox of [0, size, -size]) {
        for (const oy of [0, size, -size]) {
          context.fillRect(x + ox, y + oy, w, h);
        }
      }
    };

    // Dashed centerlines on both street directions (tile edges).
    context.fillStyle = "#c9c08a";
    for (let a = 6; a < size; a += 26) {
      wrapRect(-1.5, a, 3, 12);
      wrapRect(a, -1.5, 12, 3);
    }

    // Zebra crossings on each approach to the intersections (tile corners).
    context.fillStyle = "rgba(214, 216, 220, 0.82)";
    for (const band of [58, size - 84]) {
      for (let b = -42; b <= 42; b += 12) {
        wrapRect(b - 3.2, band, 6.4, 26);
        wrapRect(band, b - 3.2, 26, 6.4);
      }
    }

    // Manhole covers mid-street.
    for (const [mx, my] of [
      [0, 128],
      [128, 0]
    ] as const) {
      for (const ox of [0, size]) {
        for (const oy of [0, size]) {
          const px = mx + (mx === 0 ? ox : 0);
          const py = my + (my === 0 ? oy : 0);
          context.fillStyle = "#191b1e";
          context.beginPath();
          context.arc(px, py, 7, 0, Math.PI * 2);
          context.fill();
          context.strokeStyle = "#101214";
          context.lineWidth = 1.5;
          context.beginPath();
          context.arc(px, py, 5, 0, Math.PI * 2);
          context.stroke();
        }
      }
    }

    // Oil stains on the street bands.
    for (const [sx, sy, radius] of [
      [30, 140, 12],
      [226, 62, 15],
      [92, 30, 10],
      [180, 224, 13],
      [22, 22, 9],
      [238, 198, 11]
    ] as const) {
      const gradient = context.createRadialGradient(sx, sy, 1, sx, sy, radius);
      gradient.addColorStop(0, "rgba(8, 9, 11, 0.6)");
      gradient.addColorStop(1, "rgba(8, 9, 11, 0)");
      context.fillStyle = gradient;
      context.fillRect(sx - radius, sy - radius, radius * 2, radius * 2);
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(this.worldSize / 24, this.worldSize / 24);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    return texture;
  }

  private createBuildingTexture(tint: number) {
    const canvas = document.createElement("canvas");
    canvas.width = 128;
    canvas.height = 256;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not create building texture");
    const base = new THREE.Color(tint);
    context.fillStyle = `#${base.getHexString()}`;
    context.fillRect(0, 0, canvas.width, canvas.height);

    // Faint vertical pilasters and weathering streaks.
    for (let c = 0; c < canvas.width; c += 32) {
      context.fillStyle = "rgba(0, 0, 0, 0.09)";
      context.fillRect(c, 0, 3, canvas.height);
    }
    for (let i = 0; i < 14; i += 1) {
      context.fillStyle = `rgba(0, 0, 0, ${0.04 + Math.random() * 0.08})`;
      context.fillRect(Math.random() * canvas.width, 0, 1.5 + Math.random() * 2.5, canvas.height * (0.3 + Math.random() * 0.7));
    }

    const storefrontTop = 220;
    const cols = 6;
    const rows = 12;
    const cellW = canvas.width / cols;
    const cellH = storefrontTop / rows;
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const roll = Math.random();
        // Mostly dark windows, a third warm-lit, the odd cold TV glow.
        context.fillStyle = roll < 0.3 ? "#ffe6a3" : roll < 0.34 ? "#aec4ff" : "#15191f";
        context.fillRect(c * cellW + cellW * 0.2, r * cellH + cellH * 0.18, cellW * 0.6, cellH * 0.58);
        if (roll >= 0.34 && Math.random() < 0.3) {
          // Dim reflection in some dark panes so they don't read flat.
          context.fillStyle = "rgba(120, 140, 160, 0.16)";
          context.fillRect(c * cellW + cellW * 0.22, r * cellH + cellH * 0.2, cellW * 0.25, cellH * 0.5);
        }
      }
    }

    // Street-level storefront band: awning strip, glowing shop windows, doorway.
    context.fillStyle = "#0d1015";
    context.fillRect(0, storefrontTop, canvas.width, canvas.height - storefrontTop);
    context.fillStyle = "rgba(122, 84, 48, 0.85)";
    context.fillRect(0, storefrontTop, canvas.width, 7);
    for (let s = 0; s < 3; s += 1) {
      const sx = 6 + s * 42;
      context.fillStyle = Math.random() < 0.65 ? "#e6d49b" : "#232a33";
      context.fillRect(sx, storefrontTop + 11, 28, 20);
    }
    context.fillStyle = "#1b2027";
    context.fillRect(98, storefrontTop + 9, 16, 26);

    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    return texture;
  }

  private createTerrain() {
    const segments = 96;
    const half = this.worldSize / 2;
    const vertices: number[] = [];
    const uvs: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];

    for (let zIndex = 0; zIndex <= segments; zIndex += 1) {
      const z = -half + (zIndex / segments) * this.worldSize;
      for (let xIndex = 0; xIndex <= segments; xIndex += 1) {
        const x = -half + (xIndex / segments) * this.worldSize;
        vertices.push(x, this.getTerrainHeight(x, z), z);
        uvs.push(xIndex / segments, zIndex / segments);
        // Large-scale tonal variation plus brown dirt patches where the cheap
        // trig "noise" peaks — breaks up the texture tiling at distance.
        const tone = 0.84 + Math.sin(x * 0.11 + z * 0.07) * 0.08 + Math.cos(x * 0.043 - z * 0.051) * 0.08;
        const dirt = Math.max(0, Math.sin(x * 0.055 + 2.1) * Math.cos(z * 0.048 - 1.3) - 0.62) * 2.2;
        colors.push(
          Math.min(1.2, tone * (1 + dirt * 0.35)),
          tone * (1 - dirt * 0.12),
          tone * (1 - dirt * 0.4)
        );
      }
    }

    for (let zIndex = 0; zIndex < segments; zIndex += 1) {
      for (let xIndex = 0; xIndex < segments; xIndex += 1) {
        const a = zIndex * (segments + 1) + xIndex;
        const b = a + 1;
        const c = a + segments + 1;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const grassTexture = this.createGrassTexture();
    const terrain = new THREE.Mesh(
      geometry,
      new THREE.MeshStandardMaterial({
        map: grassTexture,
        color: 0xffffff,
        vertexColors: true,
        roughness: 0.96,
        metalness: 0.01
      })
    );
    terrain.receiveShadow = true;
    this.addToWorld(terrain);
  }

  private createGrassTexture() {
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 256;
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("Could not create grass texture");
    }

    context.fillStyle = "#31512d";
    context.fillRect(0, 0, canvas.width, canvas.height);

    // Soft mottling underneath the blades: moss-bright and dirt-dark blotches.
    for (let i = 0; i < 60; i += 1) {
      const x = Math.random() * canvas.width;
      const y = Math.random() * canvas.height;
      const radius = 10 + Math.random() * 30;
      const mossy = Math.random() < 0.5;
      const gradient = context.createRadialGradient(x, y, 1, x, y, radius);
      gradient.addColorStop(0, mossy ? "rgba(84, 120, 60, 0.35)" : "rgba(56, 46, 30, 0.4)");
      gradient.addColorStop(1, "rgba(0, 0, 0, 0)");
      context.fillStyle = gradient;
      context.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    }

    for (let i = 0; i < 3400; i += 1) {
      const x = Math.random() * canvas.width;
      const y = Math.random() * canvas.height;
      const length = 3 + Math.random() * 9;
      const hue = 85 + Math.random() * 35;
      const lightness = 22 + Math.random() * 22;
      context.strokeStyle = `hsl(${hue}, ${35 + Math.random() * 30}%, ${lightness}%)`;
      context.lineWidth = Math.random() < 0.85 ? 1 : 2;
      context.beginPath();
      context.moveTo(x, y);
      context.lineTo(x + Math.random() * 3 - 1.5, y - length);
      context.stroke();
    }

    // A scattering of tiny highlights: dew and small stones.
    for (let i = 0; i < 140; i += 1) {
      const shade = 120 + Math.floor(Math.random() * 80);
      context.fillStyle = `rgba(${shade}, ${shade + 12}, ${shade - 18}, 0.5)`;
      context.fillRect(Math.random() * canvas.width, Math.random() * canvas.height, 1.5, 1.5);
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(36, 36);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    return texture;
  }

  private addFencePerimeter(half: number) {
    this.addWall(0, 2.1, -half, this.worldSize, 4.2, 1, false);
    this.addWall(0, 2.1, half, this.worldSize, 4.2, 1, false);
    this.addWall(-half, 2.1, 0, 1, 4.2, this.worldSize, false);
    this.addWall(half, 2.1, 0, 1, 4.2, this.worldSize, false);

    const assets = this.getForestAssets();
    const postSpacing = 6;
    const railPositions = [-0.9, 0.45, 1.35];
    const posts: ScatterTransform[] = [];
    const rails: ScatterTransform[] = [];

    const pushPost = (x: number, z: number) => {
      posts.push({ x, y: this.getTerrainHeight(x, z) + 1.4, z });
    };
    const pushRail = (x: number, z: number, horizontal: boolean, yOffset: number) => {
      rails.push({
        x,
        y: this.getTerrainHeight(x, z) + 1.55 + yOffset,
        z,
        rotationY: horizontal ? 0 : Math.PI / 2
      });
    };

    for (let i = -half; i <= half; i += postSpacing) {
      pushPost(i, -half + 0.7);
      pushPost(i, half - 0.7);
      pushPost(-half + 0.7, i);
      pushPost(half - 0.7, i);
      for (const railY of railPositions) {
        pushRail(i + postSpacing / 2, -half + 0.7, true, railY);
        pushRail(i + postSpacing / 2, half - 0.7, true, railY);
        pushRail(-half + 0.7, i + postSpacing / 2, false, railY);
        pushRail(half - 0.7, i + postSpacing / 2, false, railY);
      }
    }

    this.addInstancedScatter(assets.postGeometry, assets.woodMaterial, posts, true);
    this.addInstancedScatter(assets.railGeometry, assets.woodMaterial, rails);
  }

  private getTerrainHeight(x: number, z: number) {
    if (this.currentWorld === "city") return 0;
    if (this.isCabinFootprint(x, z, 0)) {
      const cabin = this.cabins.find((candidate) => this.isInsideCabin(candidate.x, candidate.z, x, z, 0));
      if (cabin) return this.rawTerrainHeight(cabin.x, cabin.z);
    }
    return this.rawTerrainHeight(x, z);
  }

  private isCabinFootprint(x: number, z: number, padding: number) {
    return this.cabins.some((cabin) => this.isInsideCabin(cabin.x, cabin.z, x, z, padding));
  }

  private isInsideCabin(cabinX: number, cabinZ: number, x: number, z: number, padding: number) {
    return Math.abs(x - cabinX) <= 6.2 + padding && Math.abs(z - cabinZ) <= 7.4 + padding;
  }

  private isCaveFootprint(x: number, z: number, padding: number) {
    // Central cave is a rock mound at world origin, ~±7.5 (X) by ±8 (Z) including
    // the boulders framing the two arched entrances.
    return Math.abs(x) <= 7.5 + padding && Math.abs(z) <= 8 + padding;
  }

  private rawTerrainHeight(x: number, z: number) {
    const ridge = Math.sin(x * 0.16) * 0.55 + Math.cos(z * 0.13) * 0.42;
    const moundA = Math.max(0, 1 - Math.hypot(x + 14, z - 8) / 18) * 2.2;
    const moundB = Math.max(0, 1 - Math.hypot(x - 16, z + 15) / 16) * 1.8;
    const basin = Math.max(0, 1 - Math.hypot(x, z) / 14) * 0.65;
    return ridge + moundA + moundB - basin;
  }

  private addCabin(x: number, z: number) {
    const y = this.getTerrainHeight(x, z);
    const wallMaterial = new THREE.MeshStandardMaterial({ color: 0x765239, roughness: 0.78 });
    const darkWood = new THREE.MeshStandardMaterial({ color: 0x4a2f20, roughness: 0.84 });
    const floorMaterial = new THREE.MeshStandardMaterial({ color: 0x5b412e, roughness: 0.82 });
    const roofMaterial = new THREE.MeshStandardMaterial({ color: 0x3a4041, roughness: 0.74, metalness: 0.06 });
    const windowMaterial = new THREE.MeshStandardMaterial({
      color: 0xf1c878,
      emissive: 0xb86d22,
      emissiveIntensity: 0.5,
      roughness: 0.35
    });

    const addPart = (
      width: number,
      height: number,
      depth: number,
      offsetX: number,
      offsetY: number,
      offsetZ: number,
      material: THREE.Material,
      collides = true
    ) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
      mesh.position.set(x + offsetX, y + offsetY, z + offsetZ);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.addToWorld(mesh);
      if (collides) this.walls.push({ box: new THREE.Box3().setFromObject(mesh) });
      return mesh;
    };

    addPart(11, 0.28, 9, 0, 0.08, 0, floorMaterial, false);
    addPart(11.4, 2.8, 0.45, 0, 1.42, 4.25, wallMaterial);
    addPart(0.45, 2.8, 8.1, -5.5, 1.42, 0, wallMaterial);
    addPart(0.45, 2.8, 8.1, 5.5, 1.42, 0, wallMaterial);

    addPart(3.7, 2.8, 0.5, -3.85, 1.42, -4.95, wallMaterial);
    addPart(3.7, 2.8, 0.5, 3.85, 1.42, -4.95, wallMaterial);
    addPart(3.4, 0.85, 0.5, 0, 2.55, -4.95, wallMaterial);

    const openDoor = addPart(1.15, 2.1, 0.16, -1.15, 1.05, -5.2, darkWood, false);
    openDoor.rotation.y = THREE.MathUtils.degToRad(-62);
    addPart(0.18, 2.35, 0.24, -1.85, 1.18, -4.95, darkWood, false);
    addPart(0.18, 2.35, 0.24, 1.85, 1.18, -4.95, darkWood, false);

    addPart(1.15, 0.7, 0.08, -3.1, 1.55, -5.2, windowMaterial, false);
    addPart(1.15, 0.7, 0.08, 3.1, 1.55, -5.2, windowMaterial, false);

    const roofLeft = addPart(11.9, 0.34, 5.9, 0, 3.34, -1.8, roofMaterial, false);
    roofLeft.rotation.x = THREE.MathUtils.degToRad(-24);
    const roofRight = addPart(11.9, 0.34, 5.9, 0, 3.34, 1.8, roofMaterial, false);
    roofRight.rotation.x = THREE.MathUtils.degToRad(24);
    addPart(12.2, 0.3, 0.35, 0, 3.68, 0, darkWood, false);
    addPart(12.1, 0.18, 9.7, 0, 3.15, 0, roofMaterial, true).visible = false;

    const chimney = addPart(0.85, 2, 0.85, 3.7, 4.0, 1.35, new THREE.MeshStandardMaterial({ color: 0x353331, roughness: 0.9 }), false);
    chimney.rotation.y = THREE.MathUtils.degToRad(8);

    const porch = addPart(4.5, 0.18, 2.2, 0, 0.18, -6.05, floorMaterial, false);
    porch.castShadow = false;
    addPart(0.18, 1.4, 0.18, -2.05, 0.86, -6.8, darkWood, false);
    addPart(0.18, 1.4, 0.18, 2.05, 0.86, -6.8, darkWood, false);

    const cabinLight = new THREE.PointLight(0xffb15e, 1.2, 11);
    cabinLight.position.set(x, y + 2.1, z - 1.2);
    this.addToWorld(cabinLight);
  }

  private addCave(x: number, z: number, rocks: ScatterTransform[]) {
    const y = this.getTerrainHeight(x, z);
    const stone = new THREE.MeshStandardMaterial({ color: 0x5a5f5b, roughness: 0.95, metalness: 0.02 });
    const darkStone = new THREE.MeshStandardMaterial({ color: 0x3b3f3d, roughness: 0.98, metalness: 0.02 });

    const addPart = (
      width: number,
      height: number,
      depth: number,
      offsetX: number,
      offsetY: number,
      offsetZ: number,
      material: THREE.Material,
      collides = true
    ) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
      mesh.position.set(x + offsetX, y + offsetY, z + offsetZ);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.addToWorld(mesh);
      if (collides) this.walls.push({ box: new THREE.Box3().setFromObject(mesh) });
      return mesh;
    };

    // Cave-floor slab at ground level (decorative).
    addPart(14, 0.16, 14, 0, 0.08, 0, darkStone, false);

    // Solid side walls (no openings) along the X edges.
    addPart(1.2, 4.2, 13.4, -6.6, 2.1, 0, stone);
    addPart(1.2, 4.2, 13.4, 6.6, 2.1, 0, stone);

    // North/South walls are pierced by a wide arched hole (the entrances). Each
    // side is just short jamb stubs + an overhead lintel, leaving a flush ~6-wide
    // opening with no protruding side walls or inside corners for enemies to snag
    // on. The hole reads as a passage carved straight through the rock.
    for (const wallZ of [-6.1, 6.1]) {
      addPart(3.6, 4.2, 1.2, -4.8, 2.1, wallZ, stone);
      addPart(3.6, 4.2, 1.2, 4.8, 2.1, wallZ, stone);
      // Lintel spanning the opening; bottom sits ~2.9 up so everyone walks under it.
      addPart(6.6, 1.35, 1.2, 0, 3.53, wallZ, stone);
    }

    // Chamber roof (underside ~4.0, well above the 1.65 head height).
    addPart(15, 0.8, 15, 0, 4.6, 0, darkStone);

    // Boulders piled over the roof and around the corners to read as a rock
    // mound; they join the arena-wide instanced rock batch.
    const boulders: Array<[number, number, number, number]> = [
      [0, 5.4, 0, 3.6],
      [-3.4, 5.0, 2.6, 2.6],
      [3.6, 4.9, -2.2, 2.8],
      [2.8, 4.7, 3.2, 2.2],
      [-3.0, 4.8, -3.0, 2.4],
      [-7.0, 2.4, 4.4, 2.6],
      [7.2, 2.4, -4.0, 2.6],
      [7.0, 2.2, 4.2, 2.3],
      [-7.2, 2.2, -4.2, 2.3],
      // Boulders flanking and crowning each arched hole so it reads as carved rock.
      [-4.6, 1.9, 7.0, 2.2],
      [4.6, 1.9, 7.0, 2.2],
      [0, 4.3, 7.0, 2.4],
      [-4.6, 1.9, -7.0, 2.2],
      [4.6, 1.9, -7.0, 2.2],
      [0, 4.3, -7.0, 2.4]
    ];
    for (let i = 0; i < boulders.length; i += 1) {
      const [bx, by, bz, scale] = boulders[i];
      rocks.push({
        x: x + bx,
        y: y + by,
        z: z + bz,
        rotationX: i * 0.37,
        rotationY: i * 1.21,
        rotationZ: i * 0.19,
        scaleX: 1.3 * scale,
        scaleY: 0.8 * scale,
        scaleZ: 1.1 * scale,
        color: new THREE.Color().setScalar(i % 2 === 0 ? 1 : 1.2)
      });
    }

    // Dim, cool interior light so the chamber reads as a cave (not pitch black).
    const caveLight = new THREE.PointLight(0x8fb0c8, 0.7, 12);
    caveLight.position.set(x, y + 2.8, z);
    this.addToWorld(caveLight);
  }

  private addWeaponPickup(weapon: WeaponName, x: number, z: number) {
    const y = this.getTerrainHeight(x, z);
    const group = new THREE.Group();
    const metal = new THREE.MeshStandardMaterial({ color: 0x525755, roughness: 0.35, metalness: 0.65 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x171717, roughness: 0.55, metalness: 0.35 });
    const glow = new THREE.MeshStandardMaterial({
      color: weapon === "grenade" ? 0x9be35b : weapon === "rocket" || weapon === "flamethrower" || weapon === "chainsaw" ? 0xffd36b : 0x9fd7ff,
      emissive: weapon === "grenade" ? 0x4f9f2f : weapon === "rocket" || weapon === "flamethrower" || weapon === "chainsaw" ? 0xa85b14 : 0x2b7db0,
      emissiveIntensity: 0.7
    });

    if (weapon === "shotgun") {
      const stock = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.18, 0.22), dark);
      const barrelA = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.09, 0.09), metal);
      const barrelB = barrelA.clone();
      stock.position.x = -0.36;
      barrelA.position.set(0.48, 0.06, -0.06);
      barrelB.position.set(0.48, 0.06, 0.06);
      group.add(stock, barrelA, barrelB);
    } else if (weapon === "rocket") {
      const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.2, 1.25, 14), metal);
      const grip = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.42, 0.18), dark);
      const rocketTip = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.34, 14), glow);
      tube.rotation.z = Math.PI / 2;
      tube.position.x = 0.2;
      grip.position.set(-0.15, -0.28, 0);
      rocketTip.rotation.z = -Math.PI / 2;
      rocketTip.position.x = 0.98;
      group.add(tube, grip, rocketTip);
    } else if (weapon === "flamethrower") {
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.74, 12), glow);
      const nozzle = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.12, 0.12), metal);
      const grip = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.42, 0.18), dark);
      tank.rotation.z = Math.PI / 2;
      tank.position.x = -0.18;
      nozzle.position.x = 0.45;
      grip.position.set(-0.18, -0.28, 0);
      group.add(tank, nozzle, grip);
    } else if (weapon === "grenade") {
      const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.3, 0.3), dark);
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.21, 0.7, 14), metal);
      const grip = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.42, 0.18), dark);
      const round = new THREE.Mesh(new THREE.SphereGeometry(0.17, 14, 10), glow);
      barrel.rotation.z = Math.PI / 2;
      barrel.position.x = 0.35;
      receiver.position.x = -0.1;
      grip.position.set(-0.2, -0.28, 0);
      round.position.x = 0.72;
      group.add(receiver, barrel, grip, round);
    } else {
      const motor = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.28, 0.34), dark);
      const blade = this.createChainsawBlade(metal, 1);
      const handle = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.42, 0.18), glow);
      const guard = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.38, 0.4), metal);
      blade.position.set(0.35, 0.01, 0);
      guard.position.x = 0.15;
      handle.position.set(-0.15, -0.28, 0);
      group.add(motor, blade, guard, handle);
    }

    const marker = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.025, 8, 24), glow);
    marker.rotation.x = Math.PI / 2;
    marker.position.y = -0.2;
    group.add(marker);
    group.position.set(x, y + 0.7, z - 1.3);
    group.rotation.y = Math.PI / 2;
    group.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.castShadow = true;
        child.receiveShadow = true;
      }
    });
    this.scene.add(group);
    this.weaponPickups.push({ mesh: group, weapon, radius: 1.1 });
  }

  // Parent static environment objects here (instead of directly to the scene) so
  // an entire world can be removed in one pass by clearWorld.
  private addToWorld(...objects: THREE.Object3D[]) {
    this.worldGroup.add(...objects);
  }

  private clearWorld() {
    for (const child of [...this.worldGroup.children]) {
      child.traverse((node) => {
        if (node instanceof THREE.InstancedMesh) {
          // Frees the per-instance buffers; shared geometry/material live on.
          node.dispose();
        }
        if (node instanceof THREE.Mesh || node instanceof THREE.Points) {
          // Persistent resources are shared across world rebuilds — skip them.
          if (!this.persistentResources.has(node.geometry)) node.geometry.dispose();
          for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
            if (material !== this.wallMaterial && !this.persistentResources.has(material)) material.dispose();
          }
        }
      });
    }
    this.worldGroup.clear();
    this.walls.length = 0;
    this.fireflies = null;
    this.fireflyBase = null;

    for (const pickup of this.pickups) this.scene.remove(pickup.mesh);
    this.pickups.length = 0;
    for (const weaponPickup of this.weaponPickups) this.scene.remove(weaponPickup.mesh);
    this.weaponPickups.length = 0;
  }

  private addWall(x: number, y: number, z: number, width: number, height: number, depth: number, visible = true) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), this.wallMaterial);
    mesh.position.set(x, y, z);
    mesh.visible = visible;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.addToWorld(mesh);
    this.walls.push({ box: new THREE.Box3().setFromObject(mesh) });
  }

  private addPickup(type: Pickup["type"], x: number, z: number, amount: number) {
    const y = this.getTerrainHeight(x, z) + 0.45;
    const material = new THREE.MeshStandardMaterial({
      color: type === "health" ? 0xbf3434 : 0xd9b64a,
      emissive: type === "health" ? 0x7e1717 : 0x8f7319,
      emissiveIntensity: 0.45
    });
    const mesh = new THREE.Mesh(
      type === "health" ? new THREE.IcosahedronGeometry(0.42, 0) : new THREE.BoxGeometry(0.62, 0.42, 0.42),
      material
    );
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    this.scene.add(mesh);
    this.pickups.push({ mesh, type, amount, radius: 0.9, consumed: false });
  }

  private createChainsawBlade(material: THREE.Material, scale: number) {
    const shape = new THREE.Shape();
    shape.moveTo(-0.05 * scale, -0.09 * scale);
    shape.quadraticCurveTo(0.55 * scale, -0.18 * scale, 1.12 * scale, -0.02 * scale);
    shape.quadraticCurveTo(1.28 * scale, 0.04 * scale, 1.12 * scale, 0.11 * scale);
    shape.quadraticCurveTo(0.52 * scale, 0.2 * scale, -0.05 * scale, 0.1 * scale);
    shape.lineTo(-0.05 * scale, -0.09 * scale);
    const blade = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 0.035 * scale, bevelEnabled: false }), material);
    blade.rotation.x = Math.PI / 2;
    blade.position.z = -0.018 * scale;
    return blade;
  }

  private createWeapon() {
    this.weaponGroup.clear();
    this.weaponGroup.position.set(0, 0, 0);
    this.weaponGroup.rotation.set(0, 0, 0);
    this.chainsawPivot = null;
    this.chainsawAssembly = null;
    this.weaponGroup.add(this.muzzleLight);
    if (!this.muzzleFlash) {
      this.muzzleFlash = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: this.createMuzzleFlashTexture(),
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        })
      );
      this.muzzleFlash.visible = false;
    }
    this.weaponGroup.add(this.muzzleFlash);
    if (this.currentWeapon === "chainsaw") {
      const metal = new THREE.MeshStandardMaterial({ color: 0x9aa19a, roughness: 0.34, metalness: 0.65 });
      const dark = new THREE.MeshStandardMaterial({ color: 0x171717, roughness: 0.55, metalness: 0.35 });
      const glow = new THREE.MeshStandardMaterial({ color: 0xffc45c, emissive: 0xb15d18, emissiveIntensity: 1.1 });
      const pivot = new THREE.Group();
      const assembly = new THREE.Group();
      const motor = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.22, 0.28), dark);
      const blade = this.createChainsawBlade(metal, 0.9);
      const guard = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.28, 0.3), metal);
      const handle = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.28, 0.13), glow);
      pivot.position.set(0.12, -0.36, -0.76);
      assembly.position.set(0.18, 0.18, -0.02);
      motor.position.set(0.04, 0, 0.06);
      blade.position.set(0.14, 0.06, -0.2);
      blade.rotation.set(Math.PI / 2, Math.PI / 2, 0.08);
      guard.position.set(0.04, 0.07, -0.18);
      handle.position.set(-0.18, -0.18, 0.02);
      this.muzzleLight.position.set(0.31, -0.14, -1.8);
      assembly.add(motor, blade, guard, handle);
      pivot.add(assembly);
      this.chainsawPivot = pivot;
      this.chainsawAssembly = assembly;
      this.weaponGroup.add(pivot);
      this.weaponGroup.rotation.x = -0.28;
      if (!this.camera.children.includes(this.weaponGroup)) {
        this.camera.add(this.weaponGroup);
      }
      return;
    }
    const chunky = this.currentWeapon === "rocket" || this.currentWeapon === "flamethrower" || this.currentWeapon === "grenade";
    const grip = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, this.currentWeapon === "rifle" ? 0.36 : chunky ? 0.38 : 0.32, 0.44),
      new THREE.MeshStandardMaterial({ color: 0x191b1b, roughness: 0.5, metalness: 0.55 })
    );
    const barrel = new THREE.Mesh(
      new THREE.BoxGeometry(this.currentWeapon === "rocket" ? 0.48 : this.currentWeapon === "flamethrower" ? 0.42 : this.currentWeapon === "grenade" ? 0.44 : this.currentWeapon === "shotgun" ? 0.34 : 0.24, chunky ? 0.32 : 0.16, this.currentWeapon === "grenade" ? 0.82 : chunky ? 1.18 : this.currentWeapon === "rifle" ? 1.18 : 0.86),
      new THREE.MeshStandardMaterial({ color: 0x3b3e3d, roughness: 0.38, metalness: 0.68 })
    );
    const core = new THREE.Mesh(
      new THREE.BoxGeometry(chunky ? 0.28 : 0.12, 0.08, 0.2),
      new THREE.MeshStandardMaterial({
        color: this.currentWeapon === "grenade" ? 0x9be35b : this.currentWeapon === "rocket" || this.currentWeapon === "flamethrower" ? 0xffc45c : 0xc9f0a2,
        emissive: this.currentWeapon === "grenade" ? 0x4f9f2f : this.currentWeapon === "rocket" || this.currentWeapon === "flamethrower" ? 0xb15d18 : 0x8fcf4f,
        emissiveIntensity: 1.1
      })
    );
    grip.position.set(0.34, -0.34, -0.68);
    barrel.position.set(0.31, -0.2, -1.08);
    core.position.set(0.31, -0.18, -1.55);
    this.muzzleLight.position.set(0.31, -0.14, -1.8);
    this.muzzleFlash.position.set(0.31, -0.16, -1.78);
    this.weaponGroup.add(grip, barrel, core);

    // Per-weapon trim so each viewmodel reads distinctly up close.
    const trim = new THREE.MeshStandardMaterial({ color: 0x242727, roughness: 0.42, metalness: 0.62 });
    if (this.currentWeapon === "rifle" || this.currentWeapon === "shotgun") {
      const frontSight = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.075, 0.03), trim);
      const rearSight = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.05, 0.04), trim);
      const brake = new THREE.Mesh(new THREE.BoxGeometry(this.currentWeapon === "shotgun" ? 0.4 : 0.3, 0.2, 0.16), trim);
      frontSight.position.set(0.31, -0.09, -1.58);
      rearSight.position.set(0.31, -0.1, -0.74);
      brake.position.set(0.31, -0.2, -1.6);
      this.weaponGroup.add(frontSight, rearSight, brake);
    } else if (this.currentWeapon === "flamethrower") {
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.52, 10), trim);
      const hose = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.5, 6), trim);
      tank.rotation.x = Math.PI / 2;
      tank.position.set(0.15, -0.38, -0.72);
      hose.rotation.z = 0.5;
      hose.rotation.x = 0.9;
      hose.position.set(0.24, -0.32, -0.86);
      this.weaponGroup.add(tank, hose);
    } else if (this.currentWeapon === "rocket") {
      const exhaust = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.3, 10), trim);
      exhaust.rotation.x = -Math.PI / 2;
      exhaust.position.set(0.31, -0.2, -0.44);
      this.weaponGroup.add(exhaust);
    } else if (this.currentWeapon === "grenade") {
      const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.2, 10), trim);
      drum.rotation.z = Math.PI / 2;
      drum.position.set(0.31, -0.27, -0.86);
      this.weaponGroup.add(drum);
    }

    if (!this.camera.children.includes(this.weaponGroup)) {
      this.camera.add(this.weaponGroup);
    }
  }

  private createMuzzleFlashTexture() {
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 64;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not create muzzle flash texture");
    const gradient = context.createRadialGradient(32, 32, 2, 32, 32, 30);
    gradient.addColorStop(0, "rgba(255, 244, 214, 0.95)");
    gradient.addColorStop(0.3, "rgba(255, 190, 92, 0.7)");
    gradient.addColorStop(0.7, "rgba(255, 130, 40, 0.2)");
    gradient.addColorStop(1, "rgba(255, 120, 30, 0)");
    context.fillStyle = gradient;
    context.fillRect(0, 0, 64, 64);
    // Horizontal streak to suggest side vents.
    const streak = context.createLinearGradient(0, 32, 64, 32);
    streak.addColorStop(0, "rgba(255, 170, 70, 0)");
    streak.addColorStop(0.5, "rgba(255, 220, 150, 0.8)");
    streak.addColorStop(1, "rgba(255, 170, 70, 0)");
    context.fillStyle = streak;
    context.fillRect(0, 28, 64, 8);
    return new THREE.CanvasTexture(canvas);
  }

  private reset() {
    this.clearEnemies();
    this.clearParticles();
    this.clearRockets();
    this.clearGrenades();
    this.clearSparkPellets();
    this.clearFirePatches();
    this.clearFlameProjectiles();
    this.clearScorches();
    // If a previous run ended in the city, rebuild the forest for the new run.
    if (this.currentWorld === "city") {
      this.clearWorld();
      this.currentWorld = "forest";
      this.spawnPoints = this.forestSpawnPoints;
      this.scene.background = new THREE.Color(0x161b1d);
      this.scene.fog = new THREE.FogExp2(0x161b1d, 0.018);
      this.createArena();
    }
    this.health = 100;
    this.ammo = 48;
    this.magazine = this.maxMagazine;
    this.score = 0;
    this.wave = 0;
    this.waveSpawned = 0;
    this.waveKilled = 0;
    this.nextWaveQueued = false;
    this.survivalTime = 0;
    this.nextWaveAt = 0.5;
    this.shootCooldown = 0;
    this.reloadTime = 0;
    this.yaw = 0;
    this.pitch = 0;
    this.currentWeapon = "rifle";
    this.createWeapon();
    this.verticalVelocity = 0;
    this.grounded = true;
    this.camera.position.set(0, this.getTerrainHeight(0, 6) + this.playerEyeHeight, 6);
    this.phase = "ready";
    this.setMessage(
      "Night Terrors",
      this.isMobile ? "Survive the breach. Tap Enter to begin." : "Survive the breach. Click to enter the arena.",
      "Enter"
    );
    this.updateHud();
  }

  private clearTouchState() {
    this.joyId = null;
    this.lookId = null;
    this.keys.KeyW = false;
    this.keys.KeyS = false;
    this.keys.KeyA = false;
    this.keys.KeyD = false;
    this.keys.ShiftLeft = false;
    this.joystickBase?.classList.remove("active");
  }

  private start() {
    this.audio.resume();
    if (this.phase === "dead") {
      this.reset();
    }
    this.phase = "playing";
    this.message.classList.add("hidden");
    if (this.isMobile) {
      this.mobileControls?.classList.remove("hidden");
    } else {
      void this.renderer.domElement.requestPointerLock();
    }
  }

  private pause() {
    if (this.phase !== "playing") return;
    this.phase = "paused";
    this.clearTouchState();
    this.mobileControls?.classList.add("hidden");
    this.setMessage(
      "Paused",
      this.isMobile ? "Tap Resume to return to the breach." : "Click resume to return to the breach.",
      "Resume"
    );
  }

  private die() {
    this.phase = "dead";
    this.clearTouchState();
    this.mobileControls?.classList.add("hidden");
    if (!this.isMobile) document.exitPointerLock();
    const best = Math.max(Number(localStorage.getItem("nightfall-best") ?? 0), this.score);
    localStorage.setItem("nightfall-best", String(best));
    this.setMessage("You Fell", `Score ${this.score}. Best ${best}. Survived ${this.formatTime(this.survivalTime)}.`, "Restart");
  }

  private setMessage(title: string, text: string, action: string) {
    this.messageTitle.textContent = title;
    this.messageText.textContent = text;
    this.actionButton.textContent = action;
    this.message.classList.remove("hidden");
  }

  private applyLook(dx: number, dy: number) {
    this.yaw -= dx;
    this.pitch -= dy;
    this.pitch = THREE.MathUtils.clamp(this.pitch, -1.35, 1.35);
  }

  private look(event: MouseEvent) {
    if (this.phase !== "playing" || document.pointerLockElement !== this.renderer.domElement) return;
    this.applyLook(event.movementX * 0.0022, event.movementY * 0.002);
  }

  private update(delta: number) {
    this.updateFireflies();
    this.updateShadowCamera();
    if (this.phase !== "playing") {
      this.animateIdle(delta);
      return;
    }

    this.survivalTime += delta;
    this.shootCooldown = Math.max(0, this.shootCooldown - delta);
    this.reloadTime = Math.max(0, this.reloadTime - delta);
    this.damageFlash = Math.max(0, this.damageFlash - delta);
    this.wavePulse = Math.max(0, this.wavePulse - delta);
    this.chainsawSwingTime = Math.max(0, this.chainsawSwingTime - delta);
    this.muzzleLight.intensity = Math.max(0, this.muzzleLight.intensity - delta * 28);
    this.camera.rotation.set(this.pitch, this.yaw, 0, "YXZ");

    this.movePlayer(delta);
    this.updateWave(delta);
    this.updateEnemies(delta);
    this.updatePickups(delta);
    this.updateWeaponPickups(delta);
    this.updateRockets(delta);
    this.updateGrenades(delta);
    this.updateSparkPellets(delta);
    this.updateFlameProjectiles(delta);
    this.updateFirePatches(delta);
    this.updateParticles(delta);
    this.updateScorches(delta);
    this.updateWeapon(delta);
    this.updateHud();

    this.damageVignette.classList.toggle("visible", this.damageFlash > 0);
    this.waveFlash.classList.toggle("visible", this.wavePulse > 0);
  }

  // Keep the tight shadow box centred on the player, snapped to a coarse grid
  // so the ortho frustum doesn't shimmer as the camera moves.
  private updateShadowCamera() {
    const sx = Math.round(this.camera.position.x / 2) * 2;
    const sz = Math.round(this.camera.position.z / 2) * 2;
    this.moon.target.position.set(sx, 0, sz);
    this.moon.position.set(sx - 36, 48, sz + 24);
  }

  private animateIdle(delta: number) {
    for (const pickup of this.pickups) {
      if (pickup.consumed) continue;
      pickup.mesh.rotation.y += delta * 1.4;
      pickup.mesh.position.y =
        this.getTerrainHeight(pickup.mesh.position.x, pickup.mesh.position.z) +
        0.45 +
        Math.sin(performance.now() * 0.002 + pickup.mesh.position.x) * 0.08;
    }
  }

  private movePlayer(delta: number) {
    this.camera.getWorldDirection(this.forward);
    this.forward.y = 0;
    this.forward.normalize();
    this.right.crossVectors(this.forward, this.camera.up).normalize();
    this.move.set(0, 0, 0);

    if (this.keys.KeyW) this.move.add(this.forward);
    if (this.keys.KeyS) this.move.sub(this.forward);
    if (this.keys.KeyD) this.move.add(this.right);
    if (this.keys.KeyA) this.move.sub(this.right);

    const moving = this.move.lengthSq() > 0;
    if (moving) this.move.normalize();
    const speed = this.keys.ShiftLeft || this.keys.ShiftRight ? 7.2 : 5.1;
    const next = this.camera.position.clone();
    next.addScaledVector(this.move, speed * delta);

    if (!this.horizontalCollision(next)) {
      this.camera.position.x = next.x;
      this.camera.position.z = next.z;
    }

    this.applyVerticalPhysics(delta);

    this.runAnimation += delta * (moving ? speed : 1);
  }

  private jump() {
    if (this.phase !== "playing" || !this.grounded) return;
    this.verticalVelocity = this.jumpVelocity;
    this.grounded = false;
  }

  private applyVerticalPhysics(delta: number) {
    const previousFeetY = this.camera.position.y - this.playerEyeHeight;
    this.verticalVelocity -= this.gravity * delta;
    let nextEyeY = this.camera.position.y + this.verticalVelocity * delta;
    let nextFeetY = nextEyeY - this.playerEyeHeight;
    this.grounded = false;

    if (this.verticalVelocity <= 0) {
      const landingY = this.findLandingSurface(previousFeetY, nextFeetY);
      if (landingY !== null) {
        nextFeetY = landingY;
        nextEyeY = landingY + this.playerEyeHeight;
        this.verticalVelocity = 0;
        this.grounded = true;
      }
    } else {
      const headY = nextEyeY;
      for (const wall of this.walls) {
        if (this.circleIntersectsBoxXZ(this.camera.position.x, this.camera.position.z, this.playerRadius, wall.box)) {
          const previousHeadY = this.camera.position.y;
          if (previousHeadY <= wall.box.min.y && headY >= wall.box.min.y) {
            nextEyeY = wall.box.min.y - 0.02;
            this.verticalVelocity = 0;
            break;
          }
        }
      }
    }

    const groundEyeY = this.getTerrainHeight(this.camera.position.x, this.camera.position.z) + this.playerEyeHeight;
    this.camera.position.y = Math.max(groundEyeY, nextEyeY);
    if (this.camera.position.y === groundEyeY) {
      this.verticalVelocity = 0;
      this.grounded = true;
    }
  }

  private findLandingSurface(previousFeetY: number, nextFeetY: number) {
    let surfaceY = this.getTerrainHeight(this.camera.position.x, this.camera.position.z);
    for (const wall of this.walls) {
      if (!this.circleIntersectsBoxXZ(this.camera.position.x, this.camera.position.z, this.playerRadius, wall.box)) {
        continue;
      }
      const top = wall.box.max.y;
      const wasAbove = previousFeetY >= top - 0.04;
      const crossedTop = nextFeetY <= top;
      if (wasAbove && crossedTop && top > surfaceY) {
        surfaceY = top;
      }
    }
    return surfaceY >= nextFeetY ? surfaceY : null;
  }

  private horizontalCollision(position: THREE.Vector3) {
    const feetY = this.camera.position.y - this.playerEyeHeight;
    const headY = this.camera.position.y;
    for (const wall of this.walls) {
      const verticalOverlap = feetY < wall.box.max.y - 0.04 && headY > wall.box.min.y + 0.04;
      if (verticalOverlap && this.circleIntersectsBoxXZ(position.x, position.z, this.playerRadius, wall.box)) {
        return true;
      }
    }
    return false;
  }

  private circleIntersectsBoxXZ(x: number, z: number, radius: number, box: THREE.Box3) {
    const closestX = THREE.MathUtils.clamp(x, box.min.x, box.max.x);
    const closestZ = THREE.MathUtils.clamp(z, box.min.z, box.max.z);
    const dx = x - closestX;
    const dz = z - closestZ;
    return dx * dx + dz * dz < radius * radius;
  }

  private enemyBlockedAt(position: THREE.Vector3, radius: number) {
    const sphere = new THREE.Sphere(new THREE.Vector3(position.x, position.y + 0.9, position.z), radius);
    for (const wall of this.walls) {
      if (wall.box.intersectsSphere(sphere)) {
        return true;
      }
    }
    return false;
  }

  private moveEnemyAroundObstacles(enemy: Enemy, direction: THREE.Vector3, step: number) {
    const current = enemy.group.position;
    const candidates = [
      current.clone().addScaledVector(direction, step),
      new THREE.Vector3(current.x + direction.x * step, current.y, current.z),
      new THREE.Vector3(current.x, current.y, current.z + direction.z * step),
      current.clone().addScaledVector(new THREE.Vector3(-direction.z, 0, direction.x).normalize(), step * 0.85),
      current.clone().addScaledVector(new THREE.Vector3(direction.z, 0, -direction.x).normalize(), step * 0.85)
    ];

    for (const candidate of candidates) {
      candidate.y = this.getTerrainHeight(candidate.x, candidate.z);
      if (!this.enemyBlockedAt(candidate, enemy.radius)) {
        enemy.group.position.copy(candidate);
        return;
      }
    }
  }

  private updateWave(delta: number) {
    this.nextWaveAt -= delta;
    const thresholdReached = this.waveSpawned > 0 && this.waveKilled / this.waveSpawned >= 0.75;
    if (!this.nextWaveQueued && thresholdReached) {
      this.nextWaveQueued = true;
      this.nextWaveAt = Math.min(this.nextWaveAt, 1.4);
    }

    if ((this.enemies.length === 0 || this.nextWaveQueued) && this.nextWaveAt <= 0) {
      this.wave += 1;
      if (this.wave === 4 && this.currentWorld === "forest") this.enterCity();
      this.wavePulse = 0.5;
      this.audio.wave();
      const count = Math.min((7 + this.wave * 3) * 2, 72);
      this.waveSpawned = count;
      this.waveKilled = 0;
      this.nextWaveQueued = false;
      this.respawnConsumedPickups();
      for (let i = 0; i < count; i += 1) {
        window.setTimeout(() => this.spawnEnemy(), i * 150);
      }
      this.nextWaveAt = 999;
    }
  }

  private spawnEnemy() {
    if (this.phase !== "playing") return;
    const spawn = this.spawnPoints[Math.floor(Math.random() * this.spawnPoints.length)];
    const isRed = Math.random() < 0.28;
    const { group, body, head } = this.createZombie(isRed);
    group.position.set(spawn.x, this.getTerrainHeight(spawn.x, spawn.z), spawn.z);
    this.scene.add(group);
    const health = 45 + this.wave * 12;
    this.enemies.push({
      group,
      body,
      head,
      health,
      maxHealth: health,
      speed: (2.2 + Math.min(this.wave * 0.18, 2.6)) * (isRed ? 1.65 : 1),
      damage: (9 + Math.min(this.wave, 12)) * (isRed ? 1.25 : 1),
      attackCooldown: 0.4,
      radius: 0.7 * group.scale.x,
      score: (100 + this.wave * 15) * (isRed ? 2 : 1),
      lastPosition: group.position.clone(),
      stuckTimer: 0,
      unstickTimer: 0,
      unstickDir: new THREE.Vector3()
    });
  }

  private getZombieAssets() {
    if (!this.zombieAssets) this.zombieAssets = this.buildZombieAssets();
    return this.zombieAssets;
  }

  // Geometry and materials shared by every zombie. Only skin and shirt are
  // cloned per enemy (skin gets a random tint; shirt is mutated by hit-flash).
  private buildZombieAssets() {
    return {
      bodyGeometry: new THREE.BoxGeometry(0.72, 0.92, 0.36),
      headGeometry: new THREE.BoxGeometry(0.46, 0.42, 0.42),
      jawGeometry: new THREE.BoxGeometry(0.34, 0.12, 0.24),
      eyeGeometry: new THREE.BoxGeometry(0.08, 0.06, 0.04),
      woundGeometry: new THREE.BoxGeometry(0.28, 0.34, 0.03),
      armGeometry: new THREE.BoxGeometry(0.18, 0.88, 0.18),
      handGeometry: new THREE.BoxGeometry(0.2, 0.16, 0.2),
      legGeometry: new THREE.BoxGeometry(0.24, 0.78, 0.24),
      footGeometry: new THREE.BoxGeometry(0.28, 0.14, 0.46),
      skinBase: this.enemyMaterial,
      redSkinBase: new THREE.MeshStandardMaterial({
        color: 0x9d2923,
        emissive: 0x4c0605,
        emissiveIntensity: 0.35,
        roughness: 0.78,
        metalness: 0.02
      }),
      shirtBase: new THREE.MeshStandardMaterial({ color: 0x343d35, roughness: 0.86, metalness: 0.02 }),
      redShirtBase: new THREE.MeshStandardMaterial({ color: 0x3b1718, roughness: 0.86, metalness: 0.02 }),
      pants: new THREE.MeshStandardMaterial({ color: 0x222a31, roughness: 0.78, metalness: 0.02 }),
      redPants: new THREE.MeshStandardMaterial({ color: 0x241719, roughness: 0.78, metalness: 0.02 }),
      wound: new THREE.MeshStandardMaterial({ color: 0x5d1619, roughness: 0.72, metalness: 0.02 }),
      redWound: new THREE.MeshStandardMaterial({
        color: 0xff3c24,
        emissive: 0x661008,
        emissiveIntensity: 0.35,
        roughness: 0.72,
        metalness: 0.02
      }),
      eye: this.enemyCoreMaterial,
      redEye: new THREE.MeshStandardMaterial({ color: 0xffd05a, emissive: 0xff3b18, emissiveIntensity: 2 })
    };
  }

  private createZombie(isRed = false) {
    const assets = this.getZombieAssets();
    const group = new THREE.Group();
    const skin = (isRed ? assets.redSkinBase : assets.skinBase).clone();
    skin.color.offsetHSL(
      THREE.MathUtils.randFloatSpread(0.02),
      THREE.MathUtils.randFloatSpread(0.08),
      THREE.MathUtils.randFloatSpread(0.05)
    );
    const shirt = (isRed ? assets.redShirtBase : assets.shirtBase).clone();
    const pants = isRed ? assets.redPants : assets.pants;
    const wound = isRed ? assets.redWound : assets.wound;
    const eye = isRed ? assets.redEye : assets.eye;

    const body = new THREE.Mesh(assets.bodyGeometry, shirt);
    body.position.y = 1.05;
    body.rotation.z = THREE.MathUtils.degToRad(-5);

    const head = new THREE.Mesh(assets.headGeometry, skin);
    head.position.set(0.04, 1.74, -0.03);
    head.rotation.z = THREE.MathUtils.degToRad(8);
    head.rotation.x = THREE.MathUtils.degToRad(-7);

    const jaw = new THREE.Mesh(assets.jawGeometry, skin);
    jaw.position.set(0.03, 1.49, -0.15);
    jaw.rotation.x = THREE.MathUtils.degToRad(10);

    const leftEye = new THREE.Mesh(assets.eyeGeometry, eye);
    const rightEye = leftEye.clone();
    leftEye.position.set(-0.11, 1.79, -0.25);
    rightEye.position.set(0.15, 1.79, -0.25);

    const chestWound = new THREE.Mesh(assets.woundGeometry, wound);
    chestWound.position.set(0.1, 1.08, -0.2);
    chestWound.rotation.z = THREE.MathUtils.degToRad(10);

    const leftArm = new THREE.Mesh(assets.armGeometry, skin);
    const rightArm = leftArm.clone();
    leftArm.position.set(-0.55, 1.08, -0.24);
    rightArm.position.set(0.57, 1.12, -0.2);
    leftArm.rotation.x = THREE.MathUtils.degToRad(-54);
    leftArm.rotation.z = THREE.MathUtils.degToRad(12);
    rightArm.rotation.x = THREE.MathUtils.degToRad(-64);
    rightArm.rotation.z = THREE.MathUtils.degToRad(-16);

    const leftHand = new THREE.Mesh(assets.handGeometry, skin);
    const rightHand = leftHand.clone();
    leftHand.position.set(-0.68, 0.73, -0.64);
    rightHand.position.set(0.73, 0.76, -0.6);

    const leftLeg = new THREE.Mesh(assets.legGeometry, pants);
    const rightLeg = leftLeg.clone();
    leftLeg.position.set(-0.2, 0.38, 0.02);
    rightLeg.position.set(0.23, 0.36, -0.05);
    leftLeg.rotation.x = THREE.MathUtils.degToRad(8);
    rightLeg.rotation.x = THREE.MathUtils.degToRad(-10);

    const leftFoot = new THREE.Mesh(assets.footGeometry, pants);
    const rightFoot = leftFoot.clone();
    leftFoot.position.set(-0.2, 0.06, -0.12);
    rightFoot.position.set(0.23, 0.06, -0.22);

    group.add(body, head, jaw, leftEye, rightEye, chestWound, leftArm, rightArm, leftHand, rightHand, leftLeg, rightLeg, leftFoot, rightFoot);

    // Only the big silhouette parts cast shadows; small trim would double the
    // shadow pass cost for no visible gain. Frustum culling stays on so
    // off-screen zombies cost nothing to draw.
    const casters = new Set<THREE.Object3D>([body, head, leftArm, rightArm, leftLeg, rightLeg]);
    group.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.castShadow = casters.has(child);
        child.receiveShadow = true;
      }
    });

    // Slight size variation so a horde doesn't read as clones.
    group.scale.setScalar(THREE.MathUtils.randFloat(0.92, 1.12));

    return { group, body, head };
  }

  private updateEnemies(delta: number) {
    const player = this.camera.position;
    for (const enemy of [...this.enemies]) {
      if (enemy.dying !== undefined) {
        enemy.dying -= delta;
        // Pitch the corpse forward and sink it slightly as it fades out of play.
        const fall = 1 - Math.max(0, enemy.dying) / 0.38;
        enemy.group.rotation.x = fall * 1.45;
        enemy.group.position.y =
          this.getTerrainHeight(enemy.group.position.x, enemy.group.position.z) - fall * 0.55;
        if (enemy.dying <= 0) this.removeEnemy(enemy);
        continue;
      }
      const toPlayer = this.temp.copy(player).sub(enemy.group.position);
      toPlayer.y = 0;
      const distance = toPlayer.length();
      if (distance > 0.01) toPlayer.normalize();
      enemy.group.lookAt(player.x, enemy.group.position.y, player.z);

      if (distance > 1.35) {
        if (enemy.unstickTimer > 0) {
          // Currently backing out of a stuck spot: ignore the player and follow
          // the escape heading until the timer runs out.
          enemy.unstickTimer -= delta;
          this.moveEnemyAroundObstacles(enemy, enemy.unstickDir, enemy.speed * delta);
        } else {
          // Snapshot the horizontal position before moving so the idle bob on
          // the y-axis doesn't count as real progress.
          enemy.lastPosition.set(enemy.group.position.x, 0, enemy.group.position.z);
          this.moveEnemyAroundObstacles(enemy, toPlayer, enemy.speed * delta);

          // Detect being wedged in a corner: while chasing, the enemy should be
          // covering meaningful ground each frame. If it has barely moved for a
          // short while, kick off an escape maneuver.
          const moved = Math.hypot(
            enemy.group.position.x - enemy.lastPosition.x,
            enemy.group.position.z - enemy.lastPosition.z
          );
          if (moved < enemy.speed * delta * 0.35) {
            enemy.stuckTimer += delta;
          } else {
            enemy.stuckTimer = 0;
          }

          if (enemy.stuckTimer > 0.45) {
            // Back away from the player and to a random side to slip out.
            const side = Math.random() < 0.5 ? 1 : -1;
            enemy.unstickDir
              .set(-toPlayer.x, 0, -toPlayer.z)
              .multiplyScalar(0.6)
              .addScaledVector(new THREE.Vector3(-toPlayer.z * side, 0, toPlayer.x * side), 0.9)
              .normalize();
            enemy.unstickTimer = 0.4 + Math.random() * 0.35;
            enemy.stuckTimer = 0;
          }
        }
      } else {
        enemy.stuckTimer = 0;
        enemy.unstickTimer = 0;
        enemy.attackCooldown -= delta;
        if (enemy.attackCooldown <= 0) {
          enemy.attackCooldown = Math.max(0.55, 1.1 - this.wave * 0.03);
          this.damage(enemy.damage);
        }
      }

      const stagger = performance.now() * 0.004 + enemy.group.id;
      enemy.group.position.y = this.getTerrainHeight(enemy.group.position.x, enemy.group.position.z) + Math.sin(stagger) * 0.06;
      const leftArm = enemy.group.children[6];
      const rightArm = enemy.group.children[7];
      const leftLeg = enemy.group.children[10];
      const rightLeg = enemy.group.children[11];
      const leftFoot = enemy.group.children[12];
      const rightFoot = enemy.group.children[13];
      const head = enemy.group.children[1];
      const walk = Math.sin(stagger * 2.8);
      const counterWalk = Math.sin(stagger * 2.8 + Math.PI);
      if (leftArm) leftArm.rotation.z = THREE.MathUtils.degToRad(12) + Math.sin(stagger) * 0.18;
      if (rightArm) rightArm.rotation.z = THREE.MathUtils.degToRad(-16) - Math.sin(stagger + 0.8) * 0.18;
      if (leftLeg) {
        leftLeg.rotation.x = THREE.MathUtils.degToRad(8) + walk * 0.42;
        leftLeg.position.z = 0.02 + walk * 0.08;
      }
      if (rightLeg) {
        rightLeg.rotation.x = THREE.MathUtils.degToRad(-10) + counterWalk * 0.42;
        rightLeg.position.z = -0.05 + counterWalk * 0.08;
      }
      if (leftFoot) {
        leftFoot.rotation.x = walk > 0 ? -0.22 : 0.16;
        leftFoot.position.z = -0.12 + walk * 0.1;
      }
      if (rightFoot) {
        rightFoot.rotation.x = counterWalk > 0 ? -0.22 : 0.16;
        rightFoot.position.z = -0.22 + counterWalk * 0.1;
      }
      if (head) head.rotation.z = THREE.MathUtils.degToRad(8) + Math.sin(stagger * 0.9) * 0.08;
    }
  }

  private updatePickups(delta: number) {
    for (const pickup of [...this.pickups]) {
      if (pickup.consumed) continue;
      pickup.mesh.rotation.y += delta * 1.7;
      pickup.mesh.position.y =
        this.getTerrainHeight(pickup.mesh.position.x, pickup.mesh.position.z) +
        0.45 +
        Math.sin(performance.now() * 0.002 + pickup.mesh.position.x) * 0.08;
      if (pickup.mesh.position.distanceTo(this.camera.position) <= pickup.radius + 0.55) {
        if (pickup.type === "health") {
          this.health = Math.min(100, this.health + pickup.amount);
        } else {
          this.ammo = Math.min(120, this.ammo + pickup.amount);
        }
        this.audio.pickup();
        pickup.consumed = true;
        pickup.mesh.visible = false;
      }
    }
  }

  private respawnConsumedPickups() {
    for (const pickup of this.pickups) {
      if (!pickup.consumed) continue;
      const position = this.randomPickupPosition();
      pickup.mesh.position.set(position.x, this.getTerrainHeight(position.x, position.z) + 0.45, position.z);
      pickup.consumed = false;
      pickup.mesh.visible = true;
    }
  }

  private randomPickupPosition() {
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const x = THREE.MathUtils.randFloatSpread(112);
      const z = THREE.MathUtils.randFloatSpread(112);
      if (this.isCabinFootprint(x, z, 1.6)) continue;
      return new THREE.Vector3(x, 0, z);
    }
    return new THREE.Vector3(THREE.MathUtils.randFloatSpread(96), 0, THREE.MathUtils.randFloatSpread(96));
  }

  private updateWeaponPickups(delta: number) {
    for (const pickup of this.weaponPickups) {
      pickup.mesh.rotation.y += delta * 1.2;
      pickup.mesh.position.y =
        this.getTerrainHeight(pickup.mesh.position.x, pickup.mesh.position.z + 1.3) +
        0.7 +
        Math.sin(performance.now() * 0.003 + pickup.mesh.id) * 0.08;
      if (pickup.mesh.position.distanceTo(this.camera.position) <= pickup.radius + 0.55) {
        this.equipWeapon(pickup.weapon);
      }
    }
  }

  private equipWeapon(weapon: WeaponName) {
    if (this.currentWeapon === weapon) return;
    this.currentWeapon = weapon;
    this.magazine = this.weaponMagazineSize();
    this.reloadTime = 0;
    this.audio.pickup();
    this.createWeapon();
    this.updateHud();
  }

  private updateParticles(delta: number) {
    for (let i = this.particles.length - 1; i >= 0; i -= 1) {
      const particle = this.particles[i];
      particle.life -= delta;
      particle.velocity.y -= particle.gravity * delta;
      particle.mesh.position.addScaledVector(particle.velocity, delta);
      const scale = Math.max(0.01, particle.life / particle.maxLife);
      particle.mesh.scale.setScalar(scale);
      if (particle.life <= 0) {
        this.releaseParticle(particle);
        this.particles.splice(i, 1);
      }
    }
  }

  private updateFirePatches(delta: number) {
    for (const patch of [...this.firePatches]) {
      patch.life -= delta;
      const scale = Math.max(0.01, patch.life / patch.maxLife);
      patch.mesh.scale.setScalar(0.65 + scale * 0.7);
      if (patch.life <= 0) {
        this.scene.remove(patch.mesh);
        this.firePatches.splice(this.firePatches.indexOf(patch), 1);
      }
    }
  }

  private updateWeapon(delta: number) {
    this.muzzleFlashTime = Math.max(0, this.muzzleFlashTime - delta);
    if (this.muzzleFlash && this.muzzleFlashTime <= 0) this.muzzleFlash.visible = false;
    if (this.currentWeapon === "chainsaw" && this.chainsawSwingTime > 0) {
      const progress = 1 - this.chainsawSwingTime / this.chainsawSwingDuration;
      const clampedProgress = THREE.MathUtils.clamp(progress, 0, 1);
      const ease = Math.sin(clampedProgress * Math.PI);
      const sweep = THREE.MathUtils.smoothstep(clampedProgress, 0, 1);
      this.weaponGroup.position.set(
        THREE.MathUtils.lerp(0.018, -0.012, sweep),
        0.005 + ease * 0.018,
        ease * 0.035
      );
      this.weaponGroup.rotation.set(
        -0.28 - ease * 0.045,
        THREE.MathUtils.lerp(0.02, -0.02, sweep),
        ease * 0.02
      );
      this.chainsawPivot?.rotation.set(
        THREE.MathUtils.lerp(0.35, -1.8, sweep) - ease * 0.08,
        THREE.MathUtils.lerp(0.08, -0.08, sweep),
        THREE.MathUtils.lerp(0.1, -0.15, sweep)
      );
      return;
    }
    this.weaponGroup.position.y = Math.sin(this.runAnimation * 8) * 0.01;
    if (this.reloadTime > 0) {
      this.weaponGroup.rotation.x = Math.sin(this.reloadTime * 18) * 0.16;
    } else {
      const targetPitch = this.currentWeapon === "chainsaw" ? -0.28 : 0;
      this.weaponGroup.position.x = THREE.MathUtils.lerp(this.weaponGroup.position.x, 0, delta * 12);
      this.weaponGroup.position.z = THREE.MathUtils.lerp(this.weaponGroup.position.z, 0, delta * 12);
      this.weaponGroup.rotation.x = THREE.MathUtils.lerp(this.weaponGroup.rotation.x, targetPitch, delta * 10);
      this.weaponGroup.rotation.y = THREE.MathUtils.lerp(this.weaponGroup.rotation.y, 0, delta * 12);
      this.weaponGroup.rotation.z = THREE.MathUtils.lerp(this.weaponGroup.rotation.z, Math.sin(this.runAnimation * 4) * 0.01, delta * 12);
      if (this.chainsawPivot) {
        this.chainsawPivot.rotation.x = THREE.MathUtils.lerp(this.chainsawPivot.rotation.x, 0, delta * 14);
        this.chainsawPivot.rotation.y = THREE.MathUtils.lerp(this.chainsawPivot.rotation.y, 0, delta * 14);
        this.chainsawPivot.rotation.z = THREE.MathUtils.lerp(this.chainsawPivot.rotation.z, 0, delta * 14);
      }
      if (this.chainsawAssembly) {
        this.chainsawAssembly.rotation.x = THREE.MathUtils.lerp(this.chainsawAssembly.rotation.x, 0, delta * 14);
        this.chainsawAssembly.rotation.y = THREE.MathUtils.lerp(this.chainsawAssembly.rotation.y, 0, delta * 14);
        this.chainsawAssembly.rotation.z = THREE.MathUtils.lerp(this.chainsawAssembly.rotation.z, 0, delta * 14);
      }
    }
  }

  private shoot() {
    if (this.shootCooldown > 0 || this.reloadTime > 0 || this.phase !== "playing") return;
    if (this.currentWeapon === "chainsaw") {
      this.shootCooldown = 0.21;
      this.muzzleLight.intensity = 2.5;
      this.audio.shot();
      this.swingChainsaw();
      this.updateHud();
      return;
    }
    const ammoCost = this.currentWeapon === "shotgun" ? 2 : 1;
    if (this.magazine <= 0) {
      this.reload();
      return;
    }

    this.magazine -= Math.min(this.magazine, ammoCost);
    this.shootCooldown = this.currentWeapon === "flamethrower" ? 0.44 : this.currentWeapon === "rocket" ? 0.92 : this.currentWeapon === "grenade" ? 0.8 : this.currentWeapon === "shotgun" ? 0.58 : 0.15;
    this.muzzleLight.intensity = this.currentWeapon === "flamethrower" ? 8 : 5;
    if (this.muzzleFlash) {
      this.muzzleFlash.visible = true;
      this.muzzleFlash.material.rotation = Math.random() * Math.PI * 2;
      this.muzzleFlash.scale.setScalar(
        this.currentWeapon === "shotgun" || this.currentWeapon === "rocket" ? 0.55 : this.currentWeapon === "flamethrower" ? 0.48 : 0.38
      );
      this.muzzleFlashTime = 0.05;
    }
    if (this.currentWeapon === "rifle" || this.currentWeapon === "shotgun") this.ejectCasing();
    if (this.currentWeapon === "flamethrower") {
      this.audio.flamethrower();
    } else {
      this.audio.shot();
    }
    this.weaponGroup.position.z = this.currentWeapon === "rocket" || this.currentWeapon === "flamethrower" || this.currentWeapon === "grenade" ? 0.12 : 0.05;
    window.setTimeout(() => {
      this.weaponGroup.position.z = 0;
    }, 45);

    if (this.currentWeapon === "flamethrower") {
      this.fireFlamethrower();
    } else if (this.currentWeapon === "rocket") {
      this.fireRocket();
    } else if (this.currentWeapon === "grenade") {
      this.fireGrenade();
    } else {
      const pellets = this.currentWeapon === "shotgun" ? 7 : 1;
      for (let i = 0; i < pellets; i += 1) {
        this.fireRay(this.currentWeapon === "shotgun" ? 16 : 24, this.currentWeapon === "shotgun" ? 0.07 : 0, this.currentWeapon === "shotgun");
      }
    }

    if (this.magazine === 0) this.reload();
    this.updateHud();
  }

  private swingChainsaw() {
    this.chainsawSwingTime = this.chainsawSwingDuration;

    const forward = new THREE.Vector3();
    this.camera.getWorldDirection(forward);
    forward.y = 0;
    forward.normalize();
    for (const enemy of [...this.enemies]) {
      if (enemy.dying !== undefined) continue;
      const toEnemy = enemy.group.position.clone().sub(this.camera.position);
      toEnemy.y = 0;
      const distance = toEnemy.length();
      if (distance <= 2.45 && forward.angleTo(toEnemy.normalize()) < 0.72) {
        this.spawnImpact(enemy.group.position.clone().add(new THREE.Vector3(0, 1, 0)), 0xffc15a, 12, 4.2);
        this.killEnemy(enemy);
      }
    }
  }

  private fireRocket() {
    const direction = new THREE.Vector3();
    this.camera.getWorldDirection(direction);
    direction.normalize();
    const mesh = new THREE.Mesh(this.rocketGeometry, this.rocketMaterial);
    const start = this.camera.position.clone().add(direction.clone().multiplyScalar(1.3));
    mesh.position.copy(start);
    const light = new THREE.PointLight(0xff8c32, 2.4, 7);
    light.position.copy(start);
    this.scene.add(mesh, light);
    this.rockets.push({
      mesh,
      light,
      previousPosition: start.clone(),
      velocity: direction.multiplyScalar(34),
      distance: 0,
      maxDistance: 44
    });
  }

  private fireFlamethrower() {
    for (let i = 0; i < 4; i += 1) {
      window.setTimeout(() => {
        if (this.phase === "playing") this.spawnFlameProjectile();
      }, i * 117);
    }
  }

  private spawnFlameProjectile() {
    const forward = new THREE.Vector3();
    this.camera.getWorldDirection(forward);
    forward.normalize();
    const direction = forward
      .clone()
      .add(new THREE.Vector3(THREE.MathUtils.randFloatSpread(0.08), THREE.MathUtils.randFloatSpread(0.04), THREE.MathUtils.randFloatSpread(0.08)))
      .normalize();
    const start = this.camera.position.clone().add(direction.clone().multiplyScalar(1.2));
    const mesh = new THREE.Mesh(this.flameGeometry, this.flameMaterial);
    mesh.position.copy(start);
    this.scene.add(mesh);
    this.flameProjectiles.push({
      mesh,
      previousPosition: start.clone(),
      velocity: direction.multiplyScalar(15),
      distance: 0,
      maxDistance: 7.5,
      life: 0.55
    });
  }

  private addFirePatch(position: THREE.Vector3) {
    const mesh = new THREE.Mesh(this.firePatchGeometry, this.firePatchMaterial);
    mesh.position.copy(position);
    mesh.position.y = Math.max(mesh.position.y, this.getTerrainHeight(mesh.position.x, mesh.position.z) + 0.12);
    this.scene.add(mesh);
    this.firePatches.push({ mesh, life: 0.5, maxLife: 0.5 });
  }

  private updateFlameProjectiles(delta: number) {
    for (const flame of [...this.flameProjectiles]) {
      flame.previousPosition.copy(flame.mesh.position);
      const step = flame.velocity.clone().multiplyScalar(delta);
      flame.mesh.position.add(step);
      flame.distance += step.length();
      flame.life -= delta;
      flame.mesh.scale.setScalar(Math.max(0.2, flame.life / 0.55));

      let consumed = false;
      for (const enemy of [...this.enemies]) {
        if (enemy.dying !== undefined) continue;
        const enemyCenter = enemy.group.position.clone().add(new THREE.Vector3(0, 0.9, 0));
        if (this.distancePointToSegment(enemyCenter, flame.previousPosition, flame.mesh.position) <= enemy.radius + 0.45) {
          this.damageEnemy(enemy, 999, enemyCenter);
          this.addFirePatch(enemyCenter);
          consumed = true;
        }
      }

      const groundY = this.getTerrainHeight(flame.mesh.position.x, flame.mesh.position.z) + 0.12;
      if (flame.mesh.position.y <= groundY) {
        flame.mesh.position.y = groundY;
        this.addFirePatch(flame.mesh.position);
        consumed = true;
      }

      if (consumed || flame.distance >= flame.maxDistance || flame.life <= 0) {
        this.scene.remove(flame.mesh);
        this.flameProjectiles.splice(this.flameProjectiles.indexOf(flame), 1);
      }
    }
  }

  private updateRockets(delta: number) {
    for (const rocket of [...this.rockets]) {
      rocket.previousPosition.copy(rocket.mesh.position);
      const step = rocket.velocity.clone().multiplyScalar(delta);
      rocket.mesh.position.add(step);
      rocket.light.position.copy(rocket.mesh.position);
      rocket.distance += step.length();

      let hitPoint: THREE.Vector3 | null = null;
      for (const enemy of [...this.enemies]) {
        if (enemy.dying !== undefined) continue;
        const enemyCenter = enemy.group.position.clone().add(new THREE.Vector3(0, 0.9, 0));
        if (this.distancePointToSegment(enemyCenter, rocket.previousPosition, rocket.mesh.position) <= enemy.radius + 0.75) {
          this.damageEnemy(enemy, 999, enemyCenter);
          hitPoint = rocket.mesh.position.clone();
        }
      }

      const groundY = this.getTerrainHeight(rocket.mesh.position.x, rocket.mesh.position.z) + 0.15;
      if (!hitPoint && rocket.mesh.position.y <= groundY) {
        hitPoint = rocket.mesh.position.clone();
        hitPoint.y = groundY;
      }
      if (!hitPoint && rocket.distance >= rocket.maxDistance) {
        hitPoint = rocket.mesh.position.clone();
      }

      if (hitPoint) {
        this.detonateRocket(rocket, hitPoint);
      }
    }
  }

  private detonateRocket(rocket: RocketProjectile, impact: THREE.Vector3) {
    this.scene.remove(rocket.mesh, rocket.light);
    this.rockets.splice(this.rockets.indexOf(rocket), 1);
    this.audio.explosion();
    this.spawnImpact(impact, 0xff9b32, 120, 8);
    this.spawnScorch(impact.x, impact.z, 2.6);

    const shockwave = new THREE.Mesh(this.shockwaveGeometry, this.rocketShockwaveMaterial);
    shockwave.position.copy(impact);
    this.scene.add(shockwave);
    this.particles.push({
      mesh: shockwave,
      velocity: new THREE.Vector3(0, 0, 0),
      life: 0.38,
      maxLife: 0.38,
      gravity: 0,
      pooled: false
    });

    for (const enemy of [...this.enemies]) {
      const distance = enemy.group.position.distanceTo(impact);
      if (distance <= 8.5) {
        this.damageEnemy(enemy, 999, enemy.group.position.clone().add(new THREE.Vector3(0, 1, 0)));
      }
    }
  }

  private fireGrenade() {
    const direction = new THREE.Vector3();
    this.camera.getWorldDirection(direction);
    direction.normalize();
    const radius = 0.1;
    const mesh = new THREE.Mesh(this.grenadeGeometry, this.grenadeMaterial);
    const start = this.camera.position.clone().add(direction.clone().multiplyScalar(1.3));
    mesh.position.copy(start);
    const light = new THREE.PointLight(0x7cff4a, 1.6, 6);
    light.position.copy(start);
    this.scene.add(mesh, light);
    // Lob the projectile: forward launch speed plus an upward bias so gravity carves a parabola.
    const velocity = direction.multiplyScalar(24);
    velocity.y += 6;
    this.grenades.push({
      mesh,
      light,
      previousPosition: start.clone(),
      velocity,
      fuse: 2.2,
      bounces: 2,
      radius
    });
  }

  private updateGrenades(delta: number) {
    for (const grenade of [...this.grenades]) {
      grenade.fuse -= delta;
      grenade.velocity.y -= this.gravity * delta;
      grenade.previousPosition.copy(grenade.mesh.position);
      grenade.mesh.position.addScaledVector(grenade.velocity, delta);
      grenade.light.position.copy(grenade.mesh.position);

      let detonateAt: THREE.Vector3 | null = null;
      for (const enemy of [...this.enemies]) {
        if (enemy.dying !== undefined) continue;
        const enemyCenter = enemy.group.position.clone().add(new THREE.Vector3(0, 0.9, 0));
        if (this.distancePointToSegment(enemyCenter, grenade.previousPosition, grenade.mesh.position) <= enemy.radius + 0.5) {
          detonateAt = grenade.mesh.position.clone();
          break;
        }
      }

      if (!detonateAt) {
        const groundY = this.getTerrainHeight(grenade.mesh.position.x, grenade.mesh.position.z) + grenade.radius;
        if (grenade.mesh.position.y <= groundY) {
          if (grenade.bounces > 0) {
            grenade.bounces -= 1;
            grenade.mesh.position.y = groundY;
            grenade.velocity.y = Math.abs(grenade.velocity.y) * 0.45;
            grenade.velocity.x *= 0.7;
            grenade.velocity.z *= 0.7;
          } else {
            detonateAt = grenade.mesh.position.clone();
            detonateAt.y = groundY;
          }
        }
      }

      if (!detonateAt && grenade.fuse <= 0) {
        detonateAt = grenade.mesh.position.clone();
      }

      if (detonateAt) {
        this.detonateGrenade(grenade, detonateAt);
      }
    }
  }

  private detonateGrenade(grenade: GrenadeProjectile, impact: THREE.Vector3) {
    this.scene.remove(grenade.mesh, grenade.light);
    this.grenades.splice(this.grenades.indexOf(grenade), 1);
    this.audio.explosion();
    this.spawnImpact(impact, 0x9be35b, 110, 7.5);
    this.spawnScorch(impact.x, impact.z, 2.2);

    const shockwave = new THREE.Mesh(this.shockwaveGeometry, this.grenadeShockwaveMaterial);
    shockwave.position.copy(impact);
    this.scene.add(shockwave);
    this.particles.push({
      mesh: shockwave,
      velocity: new THREE.Vector3(0, 0, 0),
      life: 0.38,
      maxLife: 0.38,
      gravity: 0,
      pooled: false
    });

    const blastRadius = 6;
    const maxDamage = 220;
    for (const enemy of [...this.enemies]) {
      const distance = enemy.group.position.distanceTo(impact);
      if (distance <= blastRadius) {
        const damage = maxDamage * (1 - distance / blastRadius);
        this.damageEnemy(enemy, damage, enemy.group.position.clone().add(new THREE.Vector3(0, 1, 0)));
      }
    }
  }

  private distancePointToSegment(point: THREE.Vector3, start: THREE.Vector3, end: THREE.Vector3) {
    const segment = end.clone().sub(start);
    const segmentLengthSq = segment.lengthSq();
    if (segmentLengthSq === 0) return point.distanceTo(start);
    const t = THREE.MathUtils.clamp(point.clone().sub(start).dot(segment) / segmentLengthSq, 0, 1);
    return point.distanceTo(start.clone().add(segment.multiplyScalar(t)));
  }

  private fireRay(damage: number, spread: number, sparkTrail = false) {
    const direction = new THREE.Vector3();
    this.camera.getWorldDirection(direction);
    direction.x += THREE.MathUtils.randFloatSpread(spread);
    direction.y += THREE.MathUtils.randFloatSpread(spread);
    direction.z += THREE.MathUtils.randFloatSpread(spread);
    direction.normalize();
    if (sparkTrail) this.spawnShotgunSpark(direction);
    this.raycaster.set(this.camera.position, direction);
    const enemyMeshes = this.enemies
      .filter((enemy) => enemy.dying === undefined)
      .flatMap((enemy) => [enemy.head, enemy.body]);
    const hits = this.raycaster.intersectObjects(enemyMeshes, false);
    if (hits.length > 0) {
      const hit = hits[0];
      const enemy = this.enemies.find((candidate) => candidate.body === hit.object || candidate.head === hit.object);
      if (enemy) {
        if (hit.object === enemy.head) {
          this.headshotEnemy(enemy, hit.point);
        } else {
          this.damageEnemy(enemy, damage, hit.point);
          if (sparkTrail) this.spawnImpact(hit.point, 0xffc15a, 3, 3.2);
        }
      }
    } else if (spread === 0) {
      const missPoint = this.camera.position.clone().add(direction.multiplyScalar(12));
      this.spawnImpact(missPoint, 0xffb35c);
    }
  }

  private spawnShotgunSpark(direction: THREE.Vector3) {
    const spark = new THREE.Mesh(this.sparkGeometry, this.sparkMaterial);
    const start = this.camera.position.clone().add(direction.clone().multiplyScalar(1.1));
    spark.position.copy(start);
    spark.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.clone().normalize());
    this.scene.add(spark);
    this.sparkPellets.push({
      mesh: spark,
      velocity: direction.clone().multiplyScalar(42),
      life: 0.18,
      maxLife: 0.18
    });
  }

  private updateSparkPellets(delta: number) {
    for (const spark of [...this.sparkPellets]) {
      spark.life -= delta;
      spark.mesh.position.addScaledVector(spark.velocity, delta);
      const scale = Math.max(0.01, spark.life / spark.maxLife);
      spark.mesh.scale.set(1, scale, 1);
      if (spark.life <= 0) {
        this.scene.remove(spark.mesh);
        this.sparkPellets.splice(this.sparkPellets.indexOf(spark), 1);
      }
    }
  }

  private damageEnemy(enemy: Enemy, damage: number, point: THREE.Vector3) {
    if (enemy.dying !== undefined) return;
    enemy.health -= damage;
    this.audio.hit();
    this.spawnImpact(point, 0xd6f29a);
    const material = enemy.body.material;
    if (material instanceof THREE.MeshStandardMaterial) {
      material.emissive.setHex(0xff593d);
      material.emissiveIntensity = 0.8;
      window.setTimeout(() => {
        material.emissive.setHex(0x000000);
        material.emissiveIntensity = 0;
      }, 70);
    }
    if (enemy.health <= 0) this.killEnemy(enemy);
  }

  private headshotEnemy(enemy: Enemy, point: THREE.Vector3) {
    this.audio.hit();
    this.spawnImpact(point, 0x76ff54, 34, 5.5);
    this.spawnImpact(point.clone().add(new THREE.Vector3(0, 0.18, 0)), 0xd6f29a, 18, 4.2);
    this.killEnemy(enemy);
  }

  private reload() {
    const magazineSize = this.weaponMagazineSize();
    if (this.currentWeapon === "chainsaw") return;
    if (this.reloadTime > 0 || this.magazine === magazineSize || this.ammo <= 0) return;
    this.reloadTime = 0.85;
    window.setTimeout(() => {
      if (this.phase === "dead") return;
      const needed = magazineSize - this.magazine;
      const loaded = Math.min(needed, this.ammo);
      this.magazine += loaded;
      this.ammo -= loaded;
      this.updateHud();
    }, 760);
  }

  private weaponMagazineSize() {
    if (this.currentWeapon === "shotgun") return 6;
    if (this.currentWeapon === "rocket") return 1;
    if (this.currentWeapon === "grenade") return 4;
    if (this.currentWeapon === "flamethrower") return 30;
    if (this.currentWeapon === "chainsaw") return 0;
    return this.maxMagazine;
  }

  private killEnemy(enemy: Enemy) {
    if (enemy.dying !== undefined) return;
    this.score += enemy.score;
    this.waveKilled += 1;
    this.spawnImpact(enemy.group.position.clone().add(new THREE.Vector3(0, 1, 0)), 0x9fd35b, 10);
    // The corpse collapses for a moment (animated in updateEnemies) before
    // being removed; score and wave bookkeeping happen immediately.
    enemy.dying = 0.38;
  }

  private removeEnemy(enemy: Enemy) {
    this.scene.remove(enemy.group);
    this.enemies.splice(this.enemies.indexOf(enemy), 1);
    if (this.enemies.length === 0) {
      this.nextWaveAt = Math.min(this.nextWaveAt, 1.2);
    }
  }

  private damage(amount: number) {
    this.health = Math.max(0, this.health - amount);
    this.damageFlash = 0.35;
    this.audio.hurt();
    this.updateHud();
    if (this.health <= 0) this.die();
  }

  private spawnImpact(position: THREE.Vector3, color: number, count = 5, force = 2.5) {
    for (let i = 0; i < count; i += 1) {
      const mesh = this.obtainParticle(color);
      mesh.position.copy(position);
      this.scene.add(mesh);
      this.particles.push({
        mesh,
        velocity: new THREE.Vector3(
          THREE.MathUtils.randFloatSpread(force),
          THREE.MathUtils.randFloat(0.2, force * 0.96),
          THREE.MathUtils.randFloatSpread(force)
        ),
        life: THREE.MathUtils.randFloat(0.22, 0.46),
        maxLife: 0.46,
        gravity: 4.5,
        pooled: true
      });
    }
  }

  // Small-spark meshes are pooled: shared geometry, one shared material per
  // color, and mesh objects recycled so heavy firefights never churn the GC.
  private obtainParticle(color: number) {
    let material = this.particleMaterials.get(color);
    if (!material) {
      material = new THREE.MeshBasicMaterial({ color });
      this.particleMaterials.set(color, material);
    }
    const mesh = this.particlePool.pop() ?? new THREE.Mesh(this.particleGeometry);
    mesh.material = material;
    mesh.scale.setScalar(1);
    return mesh;
  }

  private releaseParticle(particle: Particle) {
    this.scene.remove(particle.mesh);
    if (particle.pooled) this.particlePool.push(particle.mesh);
  }

  // Brass casing kicked out to the right of the weapon; rides the particle
  // system with gravity so it arcs to the ground.
  private ejectCasing() {
    const mesh = new THREE.Mesh(this.casingGeometry, this.casingMaterial);
    this.camera.getWorldDirection(this.forward);
    this.right.crossVectors(this.forward, this.camera.up).normalize();
    mesh.position
      .copy(this.camera.position)
      .addScaledVector(this.forward, 0.9)
      .addScaledVector(this.right, 0.34);
    mesh.position.y -= 0.22;
    mesh.rotation.set(Math.random() * 2, Math.random() * 2, Math.random() * 2);
    this.scene.add(mesh);
    this.particles.push({
      mesh,
      velocity: new THREE.Vector3()
        .addScaledVector(this.right, THREE.MathUtils.randFloat(1.4, 2.4))
        .add(new THREE.Vector3(0, THREE.MathUtils.randFloat(1.6, 2.4), 0)),
      life: 0.55,
      maxLife: 0.55,
      gravity: 9.5,
      pooled: false
    });
  }

  // Dark decal circle left behind by rocket/grenade blasts; a small fixed pool
  // is recycled and each mark fades out over a few seconds.
  private spawnScorch(x: number, z: number, radius: number) {
    let entry = this.scorchMarks.find((candidate) => candidate.life <= 0);
    if (!entry && this.scorchMarks.length < 10) {
      const material = new THREE.MeshBasicMaterial({ color: 0x0b0b0b, transparent: true, opacity: 0.55, depthWrite: false });
      entry = { mesh: new THREE.Mesh(this.scorchGeometry, material), material, life: 0 };
      this.scorchMarks.push(entry);
    }
    if (!entry) {
      entry = this.scorchMarks.reduce((oldest, candidate) => (candidate.life < oldest.life ? candidate : oldest));
    }
    entry.life = this.scorchLife;
    entry.material.opacity = 0.55;
    entry.mesh.scale.setScalar(radius);
    entry.mesh.position.set(x, this.getTerrainHeight(x, z) + 0.03, z);
    if (!entry.mesh.parent) this.scene.add(entry.mesh);
  }

  private updateScorches(delta: number) {
    for (const entry of this.scorchMarks) {
      if (entry.life <= 0) continue;
      entry.life -= delta;
      entry.material.opacity = 0.55 * Math.min(1, Math.max(0, entry.life) / (this.scorchLife * 0.6));
      if (entry.life <= 0 && entry.mesh.parent) this.scene.remove(entry.mesh);
    }
  }

  private clearScorches() {
    for (const entry of this.scorchMarks) {
      entry.life = 0;
      if (entry.mesh.parent) this.scene.remove(entry.mesh);
    }
  }

  private updateHud() {
    this.healthFill.style.width = `${this.health}%`;
    const weaponLabel = this.currentWeapon.toUpperCase();
    this.ammoValue.textContent = this.currentWeapon === "chainsaw" ? "CHAINSAW" : this.reloadTime > 0 ? "Reload" : `${weaponLabel} ${this.magazine}/${this.ammo}`;
    this.waveValue.textContent = String(this.wave);
    this.scoreValue.textContent = String(this.score);
    this.timeValue.textContent = this.formatTime(this.survivalTime);
  }

  private formatTime(seconds: number) {
    const minutes = Math.floor(seconds / 60);
    const remainder = Math.floor(seconds % 60)
      .toString()
      .padStart(2, "0");
    return `${minutes}:${remainder}`;
  }

  private clearEnemies() {
    for (const enemy of this.enemies) {
      this.scene.remove(enemy.group);
    }
    this.enemies.length = 0;
  }

  private clearParticles() {
    for (const particle of this.particles) {
      this.releaseParticle(particle);
    }
    this.particles.length = 0;
  }

  private clearRockets() {
    for (const rocket of this.rockets) {
      this.scene.remove(rocket.mesh, rocket.light);
    }
    this.rockets.length = 0;
  }

  private clearGrenades() {
    for (const grenade of this.grenades) {
      this.scene.remove(grenade.mesh, grenade.light);
    }
    this.grenades.length = 0;
  }

  private clearSparkPellets() {
    for (const spark of this.sparkPellets) {
      this.scene.remove(spark.mesh);
    }
    this.sparkPellets.length = 0;
  }

  private clearFirePatches() {
    for (const patch of this.firePatches) {
      this.scene.remove(patch.mesh);
    }
    this.firePatches.length = 0;
  }

  private clearFlameProjectiles() {
    for (const flame of this.flameProjectiles) {
      this.scene.remove(flame.mesh);
    }
    this.flameProjectiles.length = 0;
  }

  private resize() {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, this.isMobile ? 1.5 : 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }

  private render = () => {
    requestAnimationFrame(this.render);
    const delta = Math.min(this.clock.getDelta(), 0.05);
    this.update(delta);
    this.renderer.render(this.scene, this.camera);
    this.updateStatsOverlay();
  };
}

if (!window.WebGLRenderingContext) {
  app.innerHTML = '<div class="message"><h1>WebGL Required</h1><p>This game needs a browser with WebGL enabled.</p></div>';
} else {
  const game = new HorrorFpsGame(app);
  // Expose the instance alongside the ?stats overlay so perf debugging and
  // automated smoke checks can poke at the running game.
  if (new URLSearchParams(window.location.search).has("stats")) {
    (window as unknown as { game: HorrorFpsGame }).game = game;
  }
}
