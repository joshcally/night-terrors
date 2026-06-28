import "./style.css";
import * as THREE from "three";

type GamePhase = "ready" | "playing" | "paused" | "dead";
type WeaponName = "rifle" | "shotgun" | "rocket" | "flamethrower" | "chainsaw" | "grenade";

type Keys = Record<string, boolean>;

interface Wall {
  mesh: THREE.Object3D;
  box: THREE.Box3;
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
}

interface Particle {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  life: number;
  maxLife: number;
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
    this.setupMobileControls();
    this.bindEvents();
    this.reset();
    this.render();
  }

  private setupRenderer() {
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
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
    moon.position.set(-12, 16, 8);
    moon.castShadow = true;
    moon.shadow.mapSize.set(1024, 1024);
    this.scene.add(moon);

    this.createNightSky();
    this.createArena();
    this.createWeapon();
  }

  private createNightSky() {
    const moonMaterial = new THREE.MeshBasicMaterial({ color: 0xdfe8d2 });
    const moonDisc = new THREE.Mesh(new THREE.CircleGeometry(5.2, 48), moonMaterial);
    moonDisc.position.set(-42, 58, -82);
    moonDisc.lookAt(this.camera.position);
    this.scene.add(moonDisc);

    const starGeometry = new THREE.BufferGeometry();
    const starPositions: number[] = [];
    for (let i = 0; i < 520; i += 1) {
      const theta = THREE.MathUtils.randFloat(0, Math.PI * 2);
      const radius = THREE.MathUtils.randFloat(90, 135);
      const y = THREE.MathUtils.randFloat(28, 92);
      starPositions.push(Math.cos(theta) * radius, y, Math.sin(theta) * radius);
    }
    starGeometry.setAttribute("position", new THREE.Float32BufferAttribute(starPositions, 3));
    const stars = new THREE.Points(
      starGeometry,
      new THREE.PointsMaterial({
        color: 0xf3f6df,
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
    this.addCave(0, 0);

    const half = this.worldSize / 2;
    this.addFencePerimeter(half);

    for (let i = 0; i < 260; i += 1) {
      const edgeBias = i < 110;
      const angle = i * 2.399;
      const radius = edgeBias ? THREE.MathUtils.randFloat(58, 68) : THREE.MathUtils.randFloat(8, 62);
      const x = Math.cos(angle) * radius + THREE.MathUtils.randFloatSpread(5);
      const z = Math.sin(angle) * radius + THREE.MathUtils.randFloatSpread(5);
      if (Math.hypot(x, z) < 5) continue;
      if (this.isCabinFootprint(x, z, 2.4)) continue;
      if (this.isCaveFootprint(x, z, 2.4)) continue;
      this.addTree(x, z, THREE.MathUtils.randFloat(0.85, 1.35));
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
      this.addRock(x, z, scale);
    }

    for (const cabin of this.cabins) {
      this.addCabin(cabin.x, cabin.z);
      this.addWeaponPickup(cabin.weapon, cabin.x, cabin.z);
    }

    for (let i = 0; i < 720; i += 1) {
      const angle = i * 2.17;
      const radius = THREE.MathUtils.randFloat(4, 66);
      const x = Math.cos(angle) * radius + THREE.MathUtils.randFloatSpread(5);
      const z = Math.sin(angle) * radius + THREE.MathUtils.randFloatSpread(5);
      if (Math.hypot(x, z) < 4) continue;
      if (this.isCabinFootprint(x, z, 1.1)) continue;
      if (this.isCaveFootprint(x, z, 1.1)) continue;
      const largePlant = i % 5 === 0;
      if (largePlant) {
        this.addLargePlant(x, z, THREE.MathUtils.randFloat(1.55, 3.2));
      } else {
        this.addFern(x, z, THREE.MathUtils.randFloat(0.45, 1.45));
      }
    }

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
  // separated by streets, ringed by tall skyscrapers, with a few abandoned cars.
  // The ground is flat (getTerrainHeight returns 0 while currentWorld === "city").
  private buildCityWorld() {
    const half = this.worldSize / 2;

    // Asphalt ground plane.
    const asphalt = new THREE.Mesh(
      new THREE.PlaneGeometry(this.worldSize, this.worldSize),
      new THREE.MeshStandardMaterial({ map: this.createAsphaltTexture(), color: 0xffffff, roughness: 0.95, metalness: 0.02 })
    );
    asphalt.rotation.x = -Math.PI / 2;
    asphalt.receiveShadow = true;
    this.addToWorld(asphalt);

    // Window-lit facade materials, varied so the blocks don't look identical.
    const facadeMaterials = [0x3a4654, 0x434c52, 0x2f3a47].map(
      (tint) =>
        new THREE.MeshStandardMaterial({ map: this.createBuildingTexture(tint), color: 0xffffff, roughness: 0.78, metalness: 0.12 })
    );

    const addBuilding = (cx: number, cz: number, width: number, height: number, depth: number, material: THREE.Material) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
      mesh.position.set(cx, height / 2, cz);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.addToWorld(mesh);
      this.walls.push({ mesh, box: new THREE.Box3().setFromObject(mesh) });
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
        addBuilding(cx, cz, footprint, height, footprint, facadeMaterials[(xi + zi) % facadeMaterials.length]);
      }
    }

    // Perimeter skyscrapers ringing the grid, plus invisible boundary walls so the
    // player is reliably contained (the towers themselves leave small gaps).
    const towerMaterial = facadeMaterials[0];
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

    // A few abandoned cars left on the streets as cover.
    this.addCar(-24, 12, 0.2);
    this.addCar(24, -36, Math.PI / 2 + 0.1);
    this.addCar(0, 36, -0.3);
    this.addCar(48, 0, Math.PI / 2);
    this.addCar(-48, -24, 0.05);
    this.addCar(0, -12, Math.PI);

    // Cold street-lamp glow along the central avenues.
    for (const [x, z] of [
      [0, -24],
      [0, 24],
      [-24, 0],
      [24, 0],
      [0, 0]
    ] as const) {
      const light = new THREE.PointLight(0xaec4ff, 0.9, 26);
      light.position.set(x, 7, z);
      this.addToWorld(light);
    }

    // Supplies on the streets (no weapon pickups: the player keeps their weapon).
    this.addPickup("health", 0, -24, 28);
    this.addPickup("ammo", 24, 24, 36);
    this.addPickup("ammo", -24, -48, 36);
    this.addPickup("health", -48, 48, 28);
  }

  private addCar(x: number, z: number, rotation: number) {
    const group = new THREE.Group();
    const palette = [0x6b2b2b, 0x2b3b6b, 0x4a4a4a, 0x5a5440];
    const pseudo = Math.abs(Math.sin(x * 91.7 + z * 13.3));
    const bodyColor = palette[Math.floor(pseudo * palette.length) % palette.length];
    const bodyMaterial = new THREE.MeshStandardMaterial({ color: bodyColor, roughness: 0.7, metalness: 0.35 });
    const cabinMaterial = new THREE.MeshStandardMaterial({ color: 0x20242a, roughness: 0.4, metalness: 0.5 });
    const tireMaterial = new THREE.MeshStandardMaterial({ color: 0x111315, roughness: 0.95, metalness: 0.02 });

    const body = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.7, 4.2), bodyMaterial);
    body.position.y = 0.75;
    body.castShadow = true;
    body.receiveShadow = true;
    group.add(body);

    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.7, 2.2), cabinMaterial);
    cabin.position.set(0, 1.35, -0.2);
    cabin.castShadow = true;
    group.add(cabin);

    const wheelGeometry = new THREE.CylinderGeometry(0.42, 0.42, 0.34, 12);
    for (const [wx, wz] of [
      [0.95, 1.4],
      [-0.95, 1.4],
      [0.95, -1.4],
      [-0.95, -1.4]
    ] as const) {
      const wheel = new THREE.Mesh(wheelGeometry, tireMaterial);
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(wx, 0.42, wz);
      group.add(wheel);
    }

    group.position.set(x, 0, z);
    group.rotation.y = rotation;
    this.addToWorld(group);
    this.walls.push({ mesh: group, box: new THREE.Box3().setFromObject(group) });
  }

  private createAsphaltTexture() {
    const canvas = document.createElement("canvas");
    canvas.width = 128;
    canvas.height = 128;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not create asphalt texture");
    context.fillStyle = "#222428";
    context.fillRect(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < 1400; i += 1) {
      const shade = 24 + Math.floor(Math.random() * 22);
      context.fillStyle = `rgb(${shade}, ${shade + 2}, ${shade + 4})`;
      context.fillRect(Math.random() * canvas.width, Math.random() * canvas.height, 1.5, 1.5);
    }
    // Dashed lane marking down the middle.
    context.fillStyle = "#c9c08a";
    for (let y = 6; y < canvas.height; y += 26) {
      context.fillRect(canvas.width / 2 - 1.5, y, 3, 12);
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
    canvas.width = 64;
    canvas.height = 128;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not create building texture");
    const base = new THREE.Color(tint);
    context.fillStyle = `#${base.getHexString()}`;
    context.fillRect(0, 0, canvas.width, canvas.height);
    const cols = 5;
    const rows = 11;
    const cellW = canvas.width / cols;
    const cellH = canvas.height / rows;
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const lit = Math.random() < 0.32;
        context.fillStyle = lit ? "#ffe6a3" : "#15191f";
        context.fillRect(c * cellW + cellW * 0.2, r * cellH + cellH * 0.18, cellW * 0.6, cellH * 0.58);
      }
    }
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
    const indices: number[] = [];

    for (let zIndex = 0; zIndex <= segments; zIndex += 1) {
      const z = -half + (zIndex / segments) * this.worldSize;
      for (let xIndex = 0; xIndex <= segments; xIndex += 1) {
        const x = -half + (xIndex / segments) * this.worldSize;
        vertices.push(x, this.getTerrainHeight(x, z), z);
        uvs.push(xIndex / segments, zIndex / segments);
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
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const grassTexture = this.createGrassTexture();
    const terrain = new THREE.Mesh(
      geometry,
      new THREE.MeshStandardMaterial({ map: grassTexture, color: 0xffffff, roughness: 0.96, metalness: 0.01 })
    );
    terrain.receiveShadow = true;
    this.addToWorld(terrain);
  }

  private createGrassTexture() {
    const canvas = document.createElement("canvas");
    canvas.width = 128;
    canvas.height = 128;
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("Could not create grass texture");
    }

    context.fillStyle = "#31512d";
    context.fillRect(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < 900; i += 1) {
      const x = Math.random() * canvas.width;
      const y = Math.random() * canvas.height;
      const length = 2 + Math.random() * 7;
      const hue = 85 + Math.random() * 35;
      const lightness = 24 + Math.random() * 20;
      context.strokeStyle = `hsl(${hue}, ${35 + Math.random() * 30}%, ${lightness}%)`;
      context.lineWidth = Math.random() < 0.85 ? 1 : 2;
      context.beginPath();
      context.moveTo(x, y);
      context.lineTo(x + Math.random() * 2 - 1, y - length);
      context.stroke();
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

    const wood = new THREE.MeshStandardMaterial({ color: 0x6b4429, roughness: 0.82 });
    const postSpacing = 6;
    const railPositions = [-0.9, 0.45, 1.35];

    const addPost = (x: number, z: number) => {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.42, 2.8, 0.42), wood);
      post.position.set(x, this.getTerrainHeight(x, z) + 1.4, z);
      post.castShadow = true;
      post.receiveShadow = true;
      this.addToWorld(post);
    };

    const addRail = (x: number, z: number, horizontal: boolean, length: number, yOffset: number) => {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(horizontal ? length : 0.22, 0.18, horizontal ? 0.22 : length), wood);
      rail.position.set(x, this.getTerrainHeight(x, z) + 1.55 + yOffset, z);
      rail.castShadow = true;
      rail.receiveShadow = true;
      this.addToWorld(rail);
    };

    for (let i = -half; i <= half; i += postSpacing) {
      addPost(i, -half + 0.7);
      addPost(i, half - 0.7);
      addPost(-half + 0.7, i);
      addPost(half - 0.7, i);
      for (const railY of railPositions) {
        addRail(i + postSpacing / 2, -half + 0.7, true, postSpacing, railY);
        addRail(i + postSpacing / 2, half - 0.7, true, postSpacing, railY);
        addRail(-half + 0.7, i + postSpacing / 2, false, postSpacing, railY);
        addRail(half - 0.7, i + postSpacing / 2, false, postSpacing, railY);
      }
    }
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

  private addTree(x: number, z: number, scale: number) {
    const y = this.getTerrainHeight(x, z);
    const trunkHeight = 3.2 * scale;
    const trunkRadius = 0.34 * scale;
    const trunk = new THREE.Mesh(
      new THREE.CylinderGeometry(trunkRadius * 0.72, trunkRadius, trunkHeight, 8),
      new THREE.MeshStandardMaterial({ color: 0x5a3a26, roughness: 0.9 })
    );
    trunk.position.set(x, y + trunkHeight / 2, z);
    trunk.castShadow = true;
    trunk.receiveShadow = true;
    this.addToWorld(trunk);

    const crownMaterial = new THREE.MeshStandardMaterial({ color: 0x2f5b38, roughness: 0.82 });
    for (let layer = 0; layer < 3; layer += 1) {
      const crown = new THREE.Mesh(
        new THREE.ConeGeometry((1.35 - layer * 0.22) * scale, (2.1 - layer * 0.2) * scale, 9),
        crownMaterial
      );
      crown.position.set(x, y + trunkHeight + layer * 0.9 * scale, z);
      crown.castShadow = true;
      crown.receiveShadow = true;
      this.addToWorld(crown);
    }

    this.walls.push({ mesh: trunk, box: new THREE.Box3().setFromObject(trunk) });
  }

  private addFern(x: number, z: number, scale: number) {
    const y = this.getTerrainHeight(x, z);
    const group = new THREE.Group();
    const leafMaterial = new THREE.MeshStandardMaterial({
      color: 0x5f9a5b,
      emissive: 0x142e17,
      emissiveIntensity: 0.24,
      roughness: 0.88,
      metalness: 0.01,
      side: THREE.DoubleSide
    });
    const stemMaterial = new THREE.MeshStandardMaterial({ color: 0x3f6338, roughness: 0.9 });

    const bladeShape = new THREE.Shape();
    bladeShape.moveTo(0, 0);
    bladeShape.quadraticCurveTo(0.16 * scale, 0.22 * scale, 0.07 * scale, 0.62 * scale);
    bladeShape.quadraticCurveTo(0, 0.78 * scale, -0.07 * scale, 0.62 * scale);
    bladeShape.quadraticCurveTo(-0.16 * scale, 0.22 * scale, 0, 0);
    const bladeGeometry = new THREE.ShapeGeometry(bladeShape);

    for (let i = 0; i < 9; i += 1) {
      const pivot = new THREE.Group();
      const blade = new THREE.Mesh(bladeGeometry, leafMaterial);
      blade.position.z = 0.12 * scale;
      blade.rotation.x = THREE.MathUtils.degToRad(-52 - (i % 3) * 6);
      blade.rotation.z = THREE.MathUtils.degToRad(THREE.MathUtils.randFloatSpread(10));
      blade.castShadow = true;
      pivot.rotation.y = (i / 9) * Math.PI * 2 + THREE.MathUtils.randFloatSpread(0.18);
      pivot.add(blade);
      group.add(pivot);
    }

    const center = new THREE.Mesh(
      new THREE.CylinderGeometry(0.025 * scale, 0.055 * scale, 0.2 * scale, 6),
      stemMaterial
    );
    center.position.y = 0.09 * scale;
    group.add(center);
    group.position.set(x, y + 0.02, z);
    group.rotation.y = THREE.MathUtils.randFloat(0, Math.PI * 2);
    this.addToWorld(group);
  }

  private addLargePlant(x: number, z: number, scale: number) {
    const y = this.getTerrainHeight(x, z);
    const group = new THREE.Group();
    const leafMaterial = new THREE.MeshStandardMaterial({
      color: 0x4f8b4d,
      emissive: 0x122a14,
      emissiveIntensity: 0.22,
      roughness: 0.9,
      metalness: 0,
      side: THREE.DoubleSide
    });
    const stemMaterial = new THREE.MeshStandardMaterial({ color: 0x3d5f34, roughness: 0.92 });

    const stalk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.035 * scale, 0.06 * scale, 1.15 * scale, 6),
      stemMaterial
    );
    stalk.position.y = 0.58 * scale;
    stalk.castShadow = true;
    group.add(stalk);

    const leafShape = new THREE.Shape();
    leafShape.moveTo(0, 0);
    leafShape.quadraticCurveTo(0.38 * scale, 0.32 * scale, 0.16 * scale, 1.18 * scale);
    leafShape.quadraticCurveTo(0, 1.48 * scale, -0.16 * scale, 1.18 * scale);
    leafShape.quadraticCurveTo(-0.38 * scale, 0.32 * scale, 0, 0);
    const leafGeometry = new THREE.ShapeGeometry(leafShape);

    for (let i = 0; i < 7; i += 1) {
      const pivot = new THREE.Group();
      const leaf = new THREE.Mesh(leafGeometry, leafMaterial);
      leaf.position.y = 0.35 * scale;
      leaf.position.z = 0.22 * scale;
      leaf.rotation.x = THREE.MathUtils.degToRad(-36 - (i % 3) * 8);
      leaf.rotation.z = THREE.MathUtils.degToRad(THREE.MathUtils.randFloatSpread(12));
      leaf.castShadow = true;
      pivot.rotation.y = (i / 7) * Math.PI * 2;
      pivot.add(leaf);
      group.add(pivot);
    }

    group.position.set(x, y + 0.02, z);
    group.rotation.y = THREE.MathUtils.randFloat(0, Math.PI * 2);
    this.addToWorld(group);
  }

  private addRock(x: number, z: number, scale: number) {
    const y = this.getTerrainHeight(x, z);
    const geometry = new THREE.DodecahedronGeometry(scale, 0);
    const material = new THREE.MeshStandardMaterial({ color: 0x4b514e, roughness: 0.94, metalness: 0.04 });
    const rock = new THREE.Mesh(geometry, material);
    rock.position.set(x, y + scale * 0.55, z);
    rock.scale.set(1.25, 0.72, 0.95);
    rock.rotation.set(THREE.MathUtils.randFloat(0, 0.3), THREE.MathUtils.randFloat(0, Math.PI), THREE.MathUtils.randFloat(0, 0.25));
    rock.castShadow = true;
    rock.receiveShadow = true;
    this.addToWorld(rock);
    this.walls.push({ mesh: rock, box: new THREE.Box3().setFromObject(rock) });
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
      if (collides) this.walls.push({ mesh, box: new THREE.Box3().setFromObject(mesh) });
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

  private addCave(x: number, z: number) {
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
      if (collides) this.walls.push({ mesh, box: new THREE.Box3().setFromObject(mesh) });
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

    // Boulders piled over the roof and around the corners to read as a rock mound.
    const boulderMat = new THREE.MeshStandardMaterial({ color: 0x4b514e, roughness: 0.94, metalness: 0.04 });
    const boulderMatLight = new THREE.MeshStandardMaterial({ color: 0x5a5f5b, roughness: 0.95, metalness: 0.03 });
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
      const rock = new THREE.Mesh(
        new THREE.DodecahedronGeometry(scale, 0),
        i % 2 === 0 ? boulderMat : boulderMatLight
      );
      rock.position.set(x + bx, y + by, z + bz);
      rock.scale.set(1.3, 0.8, 1.1);
      rock.rotation.set(i * 0.37, i * 1.21, i * 0.19);
      rock.castShadow = true;
      rock.receiveShadow = true;
      this.addToWorld(rock);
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
        if (node instanceof THREE.Mesh) {
          node.geometry.dispose();
          // Skip shared materials that are reused when a world is rebuilt.
          for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
            if (material !== this.wallMaterial) material.dispose();
          }
        }
      });
    }
    this.worldGroup.clear();
    this.walls.length = 0;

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
    this.walls.push({ mesh, box: new THREE.Box3().setFromObject(mesh) });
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
    this.weaponGroup.add(grip, barrel, core);
    if (!this.camera.children.includes(this.weaponGroup)) {
      this.camera.add(this.weaponGroup);
    }
  }

  private reset() {
    this.clearEnemies();
    this.clearParticles();
    this.clearRockets();
    this.clearGrenades();
    this.clearSparkPellets();
    this.clearFirePatches();
    this.clearFlameProjectiles();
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
    this.updateWeapon(delta);
    this.updateHud();

    this.damageVignette.classList.toggle("visible", this.damageFlash > 0);
    this.waveFlash.classList.toggle("visible", this.wavePulse > 0);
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
      radius: 0.7,
      score: (100 + this.wave * 15) * (isRed ? 2 : 1),
      lastPosition: group.position.clone(),
      stuckTimer: 0,
      unstickTimer: 0,
      unstickDir: new THREE.Vector3()
    });
  }

  private createZombie(isRed = false) {
    const group = new THREE.Group();
    const skin = isRed
      ? new THREE.MeshStandardMaterial({ color: 0x9d2923, emissive: 0x4c0605, emissiveIntensity: 0.35, roughness: 0.78, metalness: 0.02 })
      : this.enemyMaterial.clone();
    const shirt = new THREE.MeshStandardMaterial({ color: isRed ? 0x3b1718 : 0x343d35, roughness: 0.86, metalness: 0.02 });
    const pants = new THREE.MeshStandardMaterial({ color: isRed ? 0x241719 : 0x222a31, roughness: 0.78, metalness: 0.02 });
    const wound = new THREE.MeshStandardMaterial({ color: isRed ? 0xff3c24 : 0x5d1619, emissive: isRed ? 0x661008 : 0x000000, emissiveIntensity: isRed ? 0.35 : 0, roughness: 0.72, metalness: 0.02 });
    const eye = isRed
      ? new THREE.MeshStandardMaterial({ color: 0xffd05a, emissive: 0xff3b18, emissiveIntensity: 2 })
      : this.enemyCoreMaterial.clone();

    const body = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.92, 0.36), shirt);
    body.position.y = 1.05;
    body.rotation.z = THREE.MathUtils.degToRad(-5);

    const head = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.42, 0.42), skin);
    head.position.set(0.04, 1.74, -0.03);
    head.rotation.z = THREE.MathUtils.degToRad(8);
    head.rotation.x = THREE.MathUtils.degToRad(-7);

    const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.12, 0.24), skin);
    jaw.position.set(0.03, 1.49, -0.15);
    jaw.rotation.x = THREE.MathUtils.degToRad(10);

    const leftEye = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.06, 0.04), eye);
    const rightEye = leftEye.clone();
    leftEye.position.set(-0.11, 1.79, -0.25);
    rightEye.position.set(0.15, 1.79, -0.25);

    const chestWound = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.34, 0.03), wound);
    chestWound.position.set(0.1, 1.08, -0.2);
    chestWound.rotation.z = THREE.MathUtils.degToRad(10);

    const leftArm = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.88, 0.18), skin);
    const rightArm = leftArm.clone();
    leftArm.position.set(-0.55, 1.08, -0.24);
    rightArm.position.set(0.57, 1.12, -0.2);
    leftArm.rotation.x = THREE.MathUtils.degToRad(-54);
    leftArm.rotation.z = THREE.MathUtils.degToRad(12);
    rightArm.rotation.x = THREE.MathUtils.degToRad(-64);
    rightArm.rotation.z = THREE.MathUtils.degToRad(-16);

    const leftHand = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.16, 0.2), skin);
    const rightHand = leftHand.clone();
    leftHand.position.set(-0.68, 0.73, -0.64);
    rightHand.position.set(0.73, 0.76, -0.6);

    const leftLeg = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.78, 0.24), pants);
    const rightLeg = leftLeg.clone();
    leftLeg.position.set(-0.2, 0.38, 0.02);
    rightLeg.position.set(0.23, 0.36, -0.05);
    leftLeg.rotation.x = THREE.MathUtils.degToRad(8);
    rightLeg.rotation.x = THREE.MathUtils.degToRad(-10);

    const leftFoot = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.14, 0.46), pants);
    const rightFoot = leftFoot.clone();
    leftFoot.position.set(-0.2, 0.06, -0.12);
    rightFoot.position.set(0.23, 0.06, -0.22);

    group.add(body, head, jaw, leftEye, rightEye, chestWound, leftArm, rightArm, leftHand, rightHand, leftLeg, rightLeg, leftFoot, rightFoot);
    group.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.castShadow = true;
        child.receiveShadow = true;
        child.frustumCulled = false;
      }
    });

    return { group, body, head };
  }

  private updateEnemies(delta: number) {
    const player = this.camera.position;
    for (const enemy of [...this.enemies]) {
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
    for (const particle of [...this.particles]) {
      particle.life -= delta;
      particle.mesh.position.addScaledVector(particle.velocity, delta);
      const scale = Math.max(0.01, particle.life / particle.maxLife);
      particle.mesh.scale.setScalar(scale);
      if (particle.life <= 0) {
        this.scene.remove(particle.mesh);
        this.particles.splice(this.particles.indexOf(particle), 1);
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
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.16, 12, 8),
      new THREE.MeshBasicMaterial({ color: 0xffc35b })
    );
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
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.24, 10, 8),
      new THREE.MeshBasicMaterial({ color: 0xff7a1c, transparent: true, opacity: 0.86 })
    );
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
    const mesh = new THREE.Mesh(
      new THREE.ConeGeometry(0.22, 0.62, 8),
      new THREE.MeshBasicMaterial({ color: 0xff7a1c, transparent: true, opacity: 0.8 })
    );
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

    const shockwave = new THREE.Mesh(
      new THREE.SphereGeometry(0.7, 18, 12),
      new THREE.MeshBasicMaterial({ color: 0xffd28a, transparent: true, opacity: 0.42 })
    );
    shockwave.position.copy(impact);
    this.scene.add(shockwave);
    this.particles.push({
      mesh: shockwave,
      velocity: new THREE.Vector3(0, 0, 0),
      life: 0.38,
      maxLife: 0.38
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
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(radius, 12, 8),
      new THREE.MeshBasicMaterial({ color: 0x9be35b })
    );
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

    const shockwave = new THREE.Mesh(
      new THREE.SphereGeometry(0.7, 18, 12),
      new THREE.MeshBasicMaterial({ color: 0xcaf59a, transparent: true, opacity: 0.42 })
    );
    shockwave.position.copy(impact);
    this.scene.add(shockwave);
    this.particles.push({
      mesh: shockwave,
      velocity: new THREE.Vector3(0, 0, 0),
      life: 0.38,
      maxLife: 0.38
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
    const enemyMeshes = this.enemies.flatMap((enemy) => [enemy.head, enemy.body]);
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
    const geometry = new THREE.CapsuleGeometry(0.025, 0.42, 4, 6);
    const material = new THREE.MeshBasicMaterial({ color: 0xffc15a });
    const spark = new THREE.Mesh(geometry, material);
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
    this.score += enemy.score;
    this.waveKilled += 1;
    this.spawnImpact(enemy.group.position.clone().add(new THREE.Vector3(0, 1, 0)), 0x9fd35b, 10);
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
    const material = new THREE.MeshBasicMaterial({ color });
    for (let i = 0; i < count; i += 1) {
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 6), material.clone());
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
        maxLife: 0.46
      });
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
      this.scene.remove(particle.mesh);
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
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }

  private render = () => {
    requestAnimationFrame(this.render);
    const delta = Math.min(this.clock.getDelta(), 0.05);
    this.update(delta);
    this.renderer.render(this.scene, this.camera);
  };
}

if (!window.WebGLRenderingContext) {
  app.innerHTML = '<div class="message"><h1>WebGL Required</h1><p>This game needs a browser with WebGL enabled.</p></div>';
} else {
  new HorrorFpsGame(app);
}
