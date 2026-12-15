import * as THREE from '../lib/three.module.js';
import { OrbitControls } from '../lib/OrbitControls.js';
import { Chess } from '../lib/chess.js';
import { THEMES, createPieceMaterial, createChessPieceMesh } from './pieces.js';
import { getBestMove, computeVisibleSquares, computeAttackedSquares } from './engine.js';
import { MultiplayerManager } from './multiplayer.js';
import { sound } from './sound.js';

const TILE = 1.1;
const FILES = 'abcdefgh';
const PIECE_GLYPHS = {
  w: { p: '♙', n: '♘', b: '♗', r: '♖', q: '♕', k: '♔' },
  b: { p: '♟', n: '♞', b: '♝', r: '♜', q: '♛', k: '♚' },
};
const PIECE_WEIGHT = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

class Chess3DApp {
  constructor() {
    this.chess = new Chess();
    this.themeKey = 'classic';

    // Game mode: 'ai' | 'local' | 'online'
    this.mode = 'ai';
    this.aiLevel = 'medium';
    this.myColor = 'w'; // Used in 'ai' and 'online'
    this.timeLimit = 600; // seconds (0 = unlimited)
    this.clocks = { w: 600, b: 600 };
    this.clockInterval = null;
    this.gameEnded = false;

    // Cool feature toggles
    this.fogOfWar = false;
    this.threatRadar = false;
    this.autoFlip = false;
    this.particlesEnabled = true;
    this.topView = false;
    this.is2DMode = false;
    this.viewSide = 'w';

    // Selection & interaction
    this.selectedSquare = null;
    this.legalTargets = [];
    this.pendingPromotion = null;
    this.lastMove = null;
    this.aiThinking = false;

    // 3D object maps
    this.squareMeshes = new Map(); // sq -> Mesh
    this.pieceMeshes = new Map();  // sq -> Group
    this.highlightMeshes = [];
    this.threatMeshes = [];
    this.fogMeshes = [];
    this.hintArrowGroup = null;
    this.animations = [];
    this.particles = [];
    this.cameraGoal = null;
    this.cameraShake = 0;

    // Pointer tracking (distinguish click vs orbit drag)
    this.pointerDownPos = { x: 0, y: 0 };
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();

    // Multiplayer setup
    this.mpColorChoice = 'w';
    this.mpTimeChoice = 600;
    this.mp = new MultiplayerManager({
      onConnected: (info) => this._onMpConnected(info),
      onDisconnected: () => this._onMpDisconnected(),
      onMessage: (msg) => this._onMpMessage(msg),
      onStatus: (text) => {
        const el = document.getElementById('mp-status-text');
        if (el) el.textContent = text;
      },
      onError: (err) => {
        this.showToast(err);
        this._resetMpModalToSetup();
      },
    });

    this.webglReady = false;
    try {
      this._initScene();
      this._buildBoard();
      this._buildAmbientStars();
      this._syncPiecesFromChess();
      this.webglReady = true;
    } catch (err) {
      console.error('WebGL init failed, falling back to 2D mode:', err);
      this.webglReady = false;
    }
    this._bindUI();
    if (window.innerWidth < 1024) {
      document.getElementById('sidebar').classList.add('collapsed');
    }
    if (!this.webglReady) {
      this._set2DMode(true);
      this.showToast('⚠️ WebGL недоступен — включён 2D режим');
    }
    this._startClockLoop();
    this._updateHUD();
    if (this.webglReady) {
      this._animate();
    }

    // Auto-join if ?room=XXXXXX is in URL
    const params = new URLSearchParams(window.location.search);
    const roomParam = params.get('room');
    if (roomParam) {
      document.getElementById('input-room-code').value = roomParam.toUpperCase();
      this._openModal('modal-friend');
      this._joinRoomUI(roomParam);
    }
  }

  // ==================== THREE.JS SCENE ====================
  _initScene() {
    const container = document.getElementById('canvas-container');
    this.scene = new THREE.Scene();

    const t = THEMES[this.themeKey];
    this.scene.background = new THREE.Color(t.bg);
    this.scene.fog = new THREE.FogExp2(t.fogColor, 0.024);

    this.camera = new THREE.PerspectiveCamera(44, window.innerWidth / window.innerHeight, 0.1, 120);
    this.camera.position.set(0, 9.6, 10.2);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.08;
    this.controls.minDistance = 5.5;
    this.controls.maxDistance = 22;
    this.controls.target.set(0, 0.2, 0);

    // Lights
    this.ambientLight = new THREE.AmbientLight(t.ambient, t.ambientIntensity);
    this.scene.add(this.ambientLight);

    this.keyLight = new THREE.DirectionalLight(t.keyLight, t.keyIntensity);
    this.keyLight.position.set(7, 14, 8);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.camera.near = 2;
    this.keyLight.shadow.camera.far = 36;
    const d = 7.5;
    this.keyLight.shadow.camera.left = -d;
    this.keyLight.shadow.camera.right = d;
    this.keyLight.shadow.camera.top = d;
    this.keyLight.shadow.camera.bottom = -d;
    this.keyLight.shadow.bias = -0.0005;
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight(t.rimLight, t.rimIntensity);
    this.rimLight.position.set(-8, 7, -9);
    this.scene.add(this.rimLight);

    // Subtle underglow beneath board
    this.glowLight = new THREE.PointLight(t.frameTrim, 1.4, 18);
    this.glowLight.position.set(0, -1.4, 0);
    this.scene.add(this.glowLight);

    // Materials
    this.whitePieceMat = createPieceMaterial('w', this.themeKey);
    this.blackPieceMat = createPieceMaterial('b', this.themeKey);

    // Events
    window.addEventListener('resize', () => this._onResize());
    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', (e) => {
      this.pointerDownPos = { x: e.clientX, y: e.clientY };
    });
    dom.addEventListener('pointerup', (e) => {
      const dx = e.clientX - this.pointerDownPos.x;
      const dy = e.clientY - this.pointerDownPos.y;
      if (Math.hypot(dx, dy) < 7) {
        this._handleBoardClick(e);
      }
    });
  }

  _buildBoard() {
    const t = THEMES[this.themeKey];
    this.boardGroup = new THREE.Group();
    this.scene.add(this.boardGroup);

    const boardSpan = TILE * 8;

    // Outer frame pedestal
    this.frameMat = new THREE.MeshStandardMaterial({
      color: t.boardFrame,
      roughness: 0.35,
      metalness: 0.25,
    });
    const frame = new THREE.Mesh(
      new THREE.BoxGeometry(boardSpan + 0.9, 0.42, boardSpan + 0.9),
      this.frameMat
    );
    frame.position.y = -0.22;
    frame.receiveShadow = true;
    this.boardGroup.add(frame);

    // Glowing trim border
    this.trimMat = new THREE.MeshStandardMaterial({
      color: t.frameTrim,
      emissive: t.frameTrim,
      emissiveIntensity: 0.35,
      roughness: 0.25,
      metalness: 0.7,
    });
    const trim = new THREE.Mesh(
      new THREE.BoxGeometry(boardSpan + 0.98, 0.08, boardSpan + 0.98),
      this.trimMat
    );
    trim.position.y = -0.39;
    this.boardGroup.add(trim);

    // 64 Squares
    this.lightSqMat = new THREE.MeshStandardMaterial({ color: t.lightSquare, roughness: 0.32, metalness: 0.08 });
    this.darkSqMat = new THREE.MeshStandardMaterial({ color: t.darkSquare, roughness: 0.36, metalness: 0.12 });
    const tileGeo = new THREE.BoxGeometry(TILE, 0.14, TILE);

    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const isLight = (r + c) % 2 === 0;
        const sq = FILES[c] + (8 - r);
        const mesh = new THREE.Mesh(tileGeo, isLight ? this.lightSqMat : this.darkSqMat);
        const pos = this._squareToWorld(sq);
        mesh.position.set(pos.x, -0.07, pos.z);
        mesh.receiveShadow = true;
        mesh.userData = { square: sq };
        this.boardGroup.add(mesh);
        this.squareMeshes.set(sq, mesh);
      }
    }

    // Coordinate labels along frame edges
    this._addBoardCoordinates();

    // Subtle reflective ground plane far below
    const floorGeo = new THREE.CircleGeometry(28, 48);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x0a0d14,
      roughness: 0.85,
      metalness: 0.1,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.46;
    floor.receiveShadow = true;
    this.scene.add(floor);
  }

  _addBoardCoordinates() {
    const makeLabel = (text) => {
      const canvas = document.createElement('canvas');
      canvas.width = 64;
      canvas.height = 64;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = 'rgba(235, 240, 255, 0.72)';
      ctx.font = 'bold 34px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, 32, 34);
      const tex = new THREE.CanvasTexture(canvas);
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.36), mat);
      mesh.rotation.x = -Math.PI / 2;
      return mesh;
    };

    const edge = TILE * 4 + 0.24;
    for (let i = 0; i < 8; i++) {
      const x = (i - 3.5) * TILE;
      const lblBottom = makeLabel(FILES[i].toUpperCase());
      lblBottom.position.set(x, 0.005, edge);
      this.boardGroup.add(lblBottom);

      const lblTop = makeLabel(FILES[i].toUpperCase());
      lblTop.position.set(x, 0.005, -edge);
      lblTop.rotation.z = Math.PI;
      this.boardGroup.add(lblTop);

      const z = (i - 3.5) * TILE;
      const lblLeft = makeLabel(String(8 - i));
      lblLeft.position.set(-edge, 0.005, z);
      this.boardGroup.add(lblLeft);

      const lblRight = makeLabel(String(8 - i));
      lblRight.position.set(edge, 0.005, z);
      lblRight.rotation.z = Math.PI;
      this.boardGroup.add(lblRight);
    }
  }

  _buildAmbientStars() {
    const count = 240;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const r = 10 + Math.random() * 24;
      const theta = Math.random() * Math.PI * 2;
      const y = -2 + Math.random() * 18;
      positions[i * 3] = Math.cos(theta) * r;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = Math.sin(theta) * r;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.starMat = new THREE.PointsMaterial({
      color: THEMES[this.themeKey].particleColor,
      size: 0.13,
      transparent: true,
      opacity: 0.55,
    });
    this.stars = new THREE.Points(geo, this.starMat);
    this.scene.add(this.stars);
  }

  _squareToWorld(sq) {
    const col = FILES.indexOf(sq[0]);
    const row = 8 - parseInt(sq[1], 10);
    return new THREE.Vector3((col - 3.5) * TILE, 0, (row - 3.5) * TILE);
  }

  // ==================== PIECES & ANIMATION ====================
  _syncPiecesFromChess() {
    if (!this.scene) {
      if (this.is2DMode) this._render2DBoard();
      return;
    }
    for (const mesh of this.pieceMeshes.values()) {
      this.scene.remove(mesh);
    }
    this.pieceMeshes.clear();

    const board = this.chess.board();
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = board[r][c];
        if (!p) continue;
        const sq = FILES[c] + (8 - r);
        const mat = p.color === 'w' ? this.whitePieceMat : this.blackPieceMat;
        const mesh = createChessPieceMesh(p.type, p.color, mat);
        const pos = this._squareToWorld(sq);
        mesh.position.copy(pos);
        mesh.userData.square = sq;
        this.scene.add(mesh);
        this.pieceMeshes.set(sq, mesh);
      }
    }
    this._refreshOverlays();
  }

  _animatePiece(mesh, fromPos, toPos, isKnight = false, onDone = null) {
    this.animations.push({
      mesh,
      from: fromPos.clone(),
      to: toPos.clone(),
      isKnight,
      t: 0,
      duration: isKnight ? 0.38 : 0.28,
      onDone,
    });
  }

  _spawnCaptureExplosion(worldPos, victimColor) {
    if (!this.particlesEnabled) return;
    const t = THEMES[this.themeKey];
    const baseColor = victimColor === 'w' ? t.whitePiece.color : t.blackPiece.color;
    const shardGeo = new THREE.OctahedronGeometry(0.11, 0);

    for (let i = 0; i < 26; i++) {
      const mat = new THREE.MeshStandardMaterial({
        color: i % 3 === 0 ? t.highlightCapture : baseColor,
        emissive: i % 3 === 0 ? t.highlightCapture : t.frameTrim,
        emissiveIntensity: 0.55,
        roughness: 0.3,
        metalness: 0.4,
      });
      const shard = new THREE.Mesh(shardGeo, mat);
      shard.position.set(worldPos.x, 0.55 + Math.random() * 0.4, worldPos.z);
      const angle = Math.random() * Math.PI * 2;
      const speed = 1.8 + Math.random() * 3.8;
      this.scene.add(shard);
      this.particles.push({
        mesh: shard,
        vel: new THREE.Vector3(Math.cos(angle) * speed, 3.2 + Math.random() * 4.0, Math.sin(angle) * speed),
        rot: new THREE.Vector3(Math.random() * 10, Math.random() * 10, Math.random() * 10),
        life: 0,
        maxLife: 0.75 + Math.random() * 0.45,
      });
    }
    this.cameraShake = 0.22;
  }

  // ==================== OVERLAYS (HIGHLIGHTS, HINT, THREATS, FOG) ====================
  _clearGroup(list) {
    for (const m of list) {
      this.scene.remove(m);
      if (m.geometry) m.geometry.dispose();
      if (m.material) m.material.dispose();
    }
    list.length = 0;
  }

  _clearHintArrow() {
    if (this.hintArrowGroup) {
      this.scene.remove(this.hintArrowGroup);
      this.hintArrowGroup = null;
    }
  }

  _showHintArrow(fromSq, toSq) {
    this._clearHintArrow();
    const p1 = this._squareToWorld(fromSq);
    const p2 = this._squareToWorld(toSq);
    p1.y = 0.28;
    p2.y = 0.28;

    const dir = new THREE.Vector3().subVectors(p2, p1);
    const len = dir.length();
    const group = new THREE.Group();

    const mat = new THREE.MeshStandardMaterial({
      color: 0xffd166,
      emissive: 0xffa600,
      emissiveIntensity: 0.75,
      roughness: 0.2,
    });

    const shaftLen = Math.max(0.2, len - 0.45);
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, shaftLen, 14), mat);
    shaft.rotation.x = Math.PI / 2;
    shaft.position.z = shaftLen / 2;
    group.add(shaft);

    const head = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.48, 16), mat);
    head.rotation.x = Math.PI / 2;
    head.position.z = shaftLen + 0.2;
    group.add(head);

    group.position.copy(p1);
    group.lookAt(p2);
    this.scene.add(group);
    this.hintArrowGroup = group;
  }

  _refreshOverlays() {
    if (!this.scene) {
      if (this.is2DMode) this._render2DBoard();
      return;
    }
    this._clearGroup(this.highlightMeshes);
    this._clearGroup(this.threatMeshes);
    this._clearGroup(this.fogMeshes);

    const t = THEMES[this.themeKey];

    // Last move subtle glow
    if (this.lastMove) {
      for (const sq of [this.lastMove.from, this.lastMove.to]) {
        this._addTileRing(sq, t.highlightSelect, 0.24, false);
      }
    }

    // Selected square
    if (this.selectedSquare) {
      this._addTileRing(this.selectedSquare, t.highlightSelect, 0.52, false);
    }

    // Legal targets
    for (const m of this.legalTargets) {
      const isCapture = Boolean(m.captured);
      this._addTileRing(
        m.to,
        isCapture ? t.highlightCapture : t.highlightMove,
        isCapture ? 0.65 : 0.55,
        !isCapture
      );
    }

    // King in check red glow
    if (this.chess.inCheck()) {
      const kingSq = this._findKingSquare(this.chess.turn());
      if (kingSq) {
        this._addTileRing(kingSq, 0xff2244, 0.78, false);
      }
    }

    // Threat Radar (squares attacked by opponent)
    if (this.threatRadar) {
      const viewer = this._getViewerColor();
      const enemy = viewer === 'w' ? 'b' : 'w';
      const attacked = computeAttackedSquares(this.chess, enemy);
      for (const sq of attacked) {
        const pos = this._squareToWorld(sq);
        const mesh = new THREE.Mesh(
          new THREE.PlaneGeometry(TILE * 0.88, TILE * 0.88),
          new THREE.MeshBasicMaterial({
            color: 0xff3b5c,
            transparent: true,
            opacity: 0.22,
            depthWrite: false,
          })
        );
        mesh.rotation.x = -Math.PI / 2;
        mesh.position.set(pos.x, 0.014, pos.z);
        this.scene.add(mesh);
        this.threatMeshes.push(mesh);
      }
    }

    // Fog of War
    const viewer = this._getViewerColor();
    const visibleSet = this.fogOfWar ? computeVisibleSquares(this.chess, viewer) : null;
    for (const [sq, mesh] of this.pieceMeshes.entries()) {
      if (!this.fogOfWar || mesh.userData.color === viewer || visibleSet.has(sq)) {
        mesh.visible = true;
      } else {
        mesh.visible = false;
      }
    }
    if (this.fogOfWar) {
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          const sq = FILES[c] + (8 - r);
          if (!visibleSet.has(sq)) {
            const pos = this._squareToWorld(sq);
            const mist = new THREE.Mesh(
              new THREE.BoxGeometry(TILE * 0.98, 0.34, TILE * 0.98),
              new THREE.MeshStandardMaterial({
                color: 0x1a2236,
                transparent: true,
                opacity: 0.68,
                roughness: 1,
                depthWrite: false,
              })
            );
            mist.position.set(pos.x, 0.17, pos.z);
            this.scene.add(mist);
            this.fogMeshes.push(mist);
          }
        }
      }
    }

    if (this.is2DMode) {
      this._render2DBoard();
    }
  }

  _render2DBoard() {
    const boardEl = document.getElementById('board-2d');
    if (!boardEl) return;
    boardEl.innerHTML = '';

    const board = this.chess.board();
    const flipped = this.viewSide === 'b';
    const viewer = this._getViewerColor();
    const visibleSet = this.fogOfWar ? computeVisibleSquares(this.chess, viewer) : null;
    const attackedSet = this.threatRadar
      ? computeAttackedSquares(this.chess, viewer === 'w' ? 'b' : 'w')
      : null;
    const kingInCheckSq = this.chess.inCheck() ? this._findKingSquare(this.chess.turn()) : null;
    const legalMap = new Map(this.legalTargets.map((m) => [m.to, Boolean(m.captured)]));

    for (let vr = 0; vr < 8; vr++) {
      for (let vc = 0; vc < 8; vc++) {
        const r = flipped ? 7 - vr : vr;
        const c = flipped ? 7 - vc : vc;
        const sq = FILES[c] + (8 - r);
        const isLight = (r + c) % 2 === 0;
        const fogged = this.fogOfWar && !visibleSet.has(sq);

        const cell = document.createElement('div');
        cell.className = `sq-2d ${isLight ? 'light' : 'dark'}`;
        if (fogged) cell.classList.add('fogged');
        if (this.lastMove && (this.lastMove.from === sq || this.lastMove.to === sq)) {
          cell.classList.add('last-move');
        }
        if (this.selectedSquare === sq) cell.classList.add('selected');
        if (kingInCheckSq === sq) cell.classList.add('in-check');
        if (attackedSet && attackedSet.has(sq)) cell.classList.add('threat');

        if (vc === 0) {
          const rankLbl = document.createElement('span');
          rankLbl.className = 'coord-2d rank';
          rankLbl.textContent = String(8 - r);
          cell.appendChild(rankLbl);
        }
        if (vr === 7) {
          const fileLbl = document.createElement('span');
          fileLbl.className = 'coord-2d file';
          fileLbl.textContent = FILES[c];
          cell.appendChild(fileLbl);
        }

        const p = board[r][c];
        if (p && (!fogged || p.color === viewer)) {
          const pieceEl = document.createElement('span');
          pieceEl.className = `piece-2d ${p.color}`;
          pieceEl.textContent = PIECE_GLYPHS[p.color][p.type];
          cell.appendChild(pieceEl);
        }

        if (legalMap.has(sq)) {
          const mark = document.createElement('span');
          mark.className = legalMap.get(sq) ? 'legal-ring' : 'legal-dot';
          cell.appendChild(mark);
        }

        cell.addEventListener('click', () => this._handleSquareClick(sq));
        boardEl.appendChild(cell);
      }
    }
  }

  _set2DMode(enabled) {
    this.is2DMode = enabled;
    const wrapper = document.getElementById('board-2d-wrapper');
    const btn2d = document.getElementById('btn-2d-mode');
    const btnTop = document.getElementById('btn-top-view');
    wrapper.classList.toggle('hidden', !enabled);
    btn2d.classList.toggle('btn-active', enabled);
    if (enabled) {
      this.topView = false;
      btnTop.classList.remove('btn-active');
      this._render2DBoard();
    }
  }

  _addTileRing(sq, color, opacity, asDot) {
    const pos = this._squareToWorld(sq);
    const geo = asDot
      ? new THREE.CircleGeometry(0.19, 24)
      : new THREE.RingGeometry(0.32, 0.48, 32);
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(pos.x, 0.02, pos.z);
    this.scene.add(mesh);
    this.highlightMeshes.push(mesh);
  }

  _findKingSquare(color) {
    const board = this.chess.board();
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = board[r][c];
        if (p && p.type === 'k' && p.color === color) {
          return FILES[c] + (8 - r);
        }
      }
    }
    return null;
  }

  _getViewerColor() {
    if (this.mode === 'online' || this.mode === 'ai') return this.myColor;
    return this.chess.turn();
  }

  // ==================== INTERACTION & GAMEPLAY ====================
  _canPlayerInteract() {
    if (this.gameEnded || this.aiThinking || this.pendingPromotion) return false;
    if (this.mode === 'ai' && this.chess.turn() !== this.myColor) return false;
    if (this.mode === 'online') {
      if (!this.mp.connected) return false;
      if (this.chess.turn() !== this.myColor) return false;
    }
    return true;
  }

  _handleBoardClick(event) {
    if (!this._canPlayerInteract()) return;

    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);

    // Raycast pieces first, then board squares
    const pieceList = Array.from(this.pieceMeshes.values()).filter((m) => m.visible);
    const pieceHits = this.raycaster.intersectObjects(pieceList, true);
    let clickedSquare = null;

    if (pieceHits.length > 0) {
      let obj = pieceHits[0].object;
      while (obj && !obj.userData.square) obj = obj.parent;
      if (obj) clickedSquare = obj.userData.square;
    } else {
      const sqHits = this.raycaster.intersectObjects(Array.from(this.squareMeshes.values()), false);
      if (sqHits.length > 0) {
        clickedSquare = sqHits[0].object.userData.square;
      }
    }

    if (!clickedSquare) {
      this.selectedSquare = null;
      this.legalTargets = [];
      this._refreshOverlays();
      return;
    }

    this._handleSquareClick(clickedSquare);
  }

  _handleSquareClick(clickedSquare) {
    if (!this._canPlayerInteract()) return;

    // If clicking a legal target, execute move
    const chosenMove = this.legalTargets.find((m) => m.to === clickedSquare);
    if (chosenMove) {
      // Check if pawn promotion
      const isPromo = this.legalTargets.some((m) => m.to === clickedSquare && m.promotion);
      if (isPromo) {
        this.pendingPromotion = { from: chosenMove.from, to: chosenMove.to };
        this._openModal('modal-promotion');
        return;
      }
      this._executeMove({ from: chosenMove.from, to: chosenMove.to }, true);
      return;
    }

    // Otherwise try selecting own piece
    const piece = this.chess.get(clickedSquare);
    if (piece && piece.color === this.chess.turn()) {
      this.selectedSquare = clickedSquare;
      this.legalTargets = this.chess.moves({ square: clickedSquare, verbose: true });
      this._refreshOverlays();
    } else {
      this.selectedSquare = null;
      this.legalTargets = [];
      this._refreshOverlays();
    }
  }

  _executeMove(moveSpec, broadcast = true) {
    this._clearHintArrow();
    const move = this.chess.move(moveSpec);
    if (!move) return;

    this.selectedSquare = null;
    this.legalTargets = [];
    this.lastMove = { from: move.from, to: move.to };

    // Handle 3D visual update with animation
    if (this.scene) {
      const movingMesh = this.pieceMeshes.get(move.from);
      const fromWorld = this._squareToWorld(move.from);
      const toWorld = this._squareToWorld(move.to);

      // Handle capture (including en passant)
      let capturedSq = move.to;
      if (move.flags.includes('e')) {
        capturedSq = move.to[0] + move.from[1];
      }
      if (move.captured) {
        const victimMesh = this.pieceMeshes.get(capturedSq);
        if (victimMesh) {
          this._spawnCaptureExplosion(this._squareToWorld(capturedSq), victimMesh.userData.color);
          this.scene.remove(victimMesh);
          this.pieceMeshes.delete(capturedSq);
        }
        sound.playCapture();
      } else {
        sound.playMove();
      }

      // Move main piece
      if (movingMesh) {
        this.pieceMeshes.delete(move.from);
        movingMesh.userData.square = move.to;
        this.pieceMeshes.set(move.to, movingMesh);

        this._animatePiece(movingMesh, fromWorld, toWorld, move.piece === 'n', () => {
          // If promotion, swap mesh to promoted piece
          if (move.promotion) {
            this.scene.remove(movingMesh);
            const mat = move.color === 'w' ? this.whitePieceMat : this.blackPieceMat;
            const newMesh = createChessPieceMesh(move.promotion, move.color, mat);
            newMesh.position.copy(toWorld);
            newMesh.userData.square = move.to;
            this.scene.add(newMesh);
            this.pieceMeshes.set(move.to, newMesh);
            this._spawnCaptureExplosion(toWorld, move.color);
          }
        });
      } else {
        this._syncPiecesFromChess();
      }

      // Handle castling rook animation
      if (move.flags.includes('k') || move.flags.includes('q')) {
        const rank = move.color === 'w' ? '1' : '8';
        const rookFrom = move.flags.includes('k') ? 'h' + rank : 'a' + rank;
        const rookTo = move.flags.includes('k') ? 'f' + rank : 'd' + rank;
        const rookMesh = this.pieceMeshes.get(rookFrom);
        if (rookMesh) {
          this.pieceMeshes.delete(rookFrom);
          rookMesh.userData.square = rookTo;
          this.pieceMeshes.set(rookTo, rookMesh);
          this._animatePiece(rookMesh, this._squareToWorld(rookFrom), this._squareToWorld(rookTo), false);
        }
      }
    } else {
      if (move.captured) sound.playCapture();
      else sound.playMove();
    }

    // Broadcast to friend if online
    if (broadcast && this.mode === 'online' && this.mp.connected) {
      this.mp.send({
        type: 'move',
        move: { from: move.from, to: move.to, promotion: move.promotion },
        clocks: this.clocks,
      });
    }

    // Check / Game Over feedback
    if (this.chess.isGameOver()) {
      this._handleGameOver();
    } else if (this.chess.inCheck()) {
      sound.playCheck();
      this.showToast('⚠️ Шах!');
    }

    // Auto-flip camera in local mode
    if (this.autoFlip && this.mode === 'local' && !this.chess.isGameOver()) {
      this._setCameraSide(this.chess.turn());
    }

    this._refreshOverlays();
    this._updateHUD();

    // Trigger AI move if it's AI's turn
    if (this.mode === 'ai' && !this.gameEnded && this.chess.turn() !== this.myColor) {
      this._triggerAIMove();
    }
  }

  _triggerAIMove() {
    this.aiThinking = true;
    this._updateHUD();
    setTimeout(() => {
      if (this.mode !== 'ai' || this.gameEnded) {
        this.aiThinking = false;
        return;
      }
      const best = getBestMove(this.chess, this.aiLevel);
      this.aiThinking = false;
      if (best) {
        this._executeMove({ from: best.from, to: best.to, promotion: best.promotion || 'q' }, false);
      }
    }, 360);
  }

  _handleGameOver(timeoutLoser = null) {
    this.gameEnded = true;
    let emoji = '🏆';
    let title = 'Игра окончена';
    let subtitle = '';
    let playerWon = true;

    if (timeoutLoser) {
      const winner = timeoutLoser === 'w' ? 'Чёрные' : 'Белые';
      title = 'Время вышло!';
      subtitle = `${winner} победили по времени`;
      playerWon = this.mode === 'local' ? true : timeoutLoser !== this.myColor;
    } else if (this.chess.isCheckmate()) {
      const winnerColor = this.chess.turn() === 'w' ? 'b' : 'w';
      const winnerName = winnerColor === 'w' ? 'Белые' : 'Чёрные';
      title = 'Мат!';
      subtitle = `${winnerName} одержали победу`;
      playerWon = this.mode === 'local' ? true : winnerColor === this.myColor;
      emoji = playerWon ? '👑' : '💀';
    } else if (this.chess.isStalemate()) {
      emoji = '🤝';
      title = 'Пат!';
      subtitle = 'Ничья — нет доступных ходов';
    } else if (this.chess.isThreefoldRepetition()) {
      emoji = '🤝';
      title = 'Ничья';
      subtitle = 'Троекратное повторение позиции';
    } else if (this.chess.isInsufficientMaterial()) {
      emoji = '🤝';
      title = 'Ничья';
      subtitle = 'Недостаточно фигур для мата';
    } else {
      emoji = '🤝';
      title = 'Ничья';
      subtitle = 'Партия завершена вничью';
    }

    sound.playGameOver(playerWon);
    document.getElementById('gameover-emoji').textContent = emoji;
    document.getElementById('gameover-title').textContent = title;
    document.getElementById('gameover-subtitle').textContent = subtitle;
    this._openModal('modal-gameover');
  }

  // ==================== NEW GAME & MODES ====================
  startNewGame({ mode, aiLevel = 'medium', myColor = 'w', timeLimit = 600, autoFlip = false }) {
    this.mode = mode;
    this.aiLevel = aiLevel;
    this.myColor = myColor;
    this.timeLimit = timeLimit;
    this.clocks = { w: timeLimit, b: timeLimit };
    this.gameEnded = false;
    this.aiThinking = false;
    this.selectedSquare = null;
    this.legalTargets = [];
    this.lastMove = null;
    this.pendingPromotion = null;
    this.autoFlip = autoFlip;
    document.getElementById('toggle-autoflip').checked = autoFlip;

    this._clearHintArrow();
    this.chess.reset();
    this._syncPiecesFromChess();
    this._setCameraSide(myColor);
    this._updateHUD();
  }

  // ==================== MULTIPLAYER HANDLERS ====================
  _onMpConnected({ roomCode, myColor, timeLimit, fog }) {
    if (typeof fog === 'boolean') {
      this.fogOfWar = fog;
      document.getElementById('toggle-fog').checked = fog;
    }
    this.startNewGame({
      mode: 'online',
      myColor,
      timeLimit: typeof timeLimit === 'number' ? timeLimit : 600,
      autoFlip: false,
    });

    document.getElementById('mp-setup').classList.add('hidden');
    document.getElementById('mp-waiting').classList.add('hidden');
    document.getElementById('mp-connected').classList.remove('hidden');
    document.getElementById('connected-room-code').textContent = roomCode;

    this._closeModal('modal-friend');
    sound.playCheck();
    this.showToast(`🟢 Друг подключился! Вы играете за ${myColor === 'w' ? 'белых' : 'чёрных'}`);
  }

  _onMpDisconnected() {
    this._resetMpModalToSetup();
    if (this.mode === 'online') {
      this.showToast('🔴 Друг отключился от комнаты');
      this.mode = 'local';
      this._updateHUD();
    }
  }

  _onMpMessage(msg) {
    if (msg.type === 'move' && msg.move) {
      if (msg.clocks) this.clocks = msg.clocks;
      this._executeMove(msg.move, false);
    } else if (msg.type === 'emote' && msg.emoji) {
      this._spawnFloatingEmote(msg.emoji);
    } else if (msg.type === 'rematch') {
      const nextColor = this.myColor === 'w' ? 'b' : 'w';
      this.startNewGame({
        mode: 'online',
        myColor: nextColor,
        timeLimit: this.timeLimit,
      });
      this._closeModal('modal-gameover');
      this.showToast(`🔁 Реванш! Теперь вы играете за ${nextColor === 'w' ? 'белых' : 'чёрных'}`);
    } else if (msg.type === 'undo') {
      this.chess.undo();
      this.lastMove = null;
      this.gameEnded = false;
      this._syncPiecesFromChess();
      this._updateHUD();
      this.showToast('↩️ Соперник отменил последний ход');
    } else if (msg.type === 'fog') {
      this.fogOfWar = Boolean(msg.enabled);
      document.getElementById('toggle-fog').checked = this.fogOfWar;
      this._refreshOverlays();
      this.showToast(this.fogOfWar ? '🌫️ Друг включил Туман войны!' : '☀️ Друг выключил Туман войны');
    }
  }

  _resetMpModalToSetup() {
    document.getElementById('mp-setup').classList.remove('hidden');
    document.getElementById('mp-waiting').classList.add('hidden');
    document.getElementById('mp-connected').classList.add('hidden');
  }

  _joinRoomUI(code) {
    document.getElementById('mp-setup').classList.add('hidden');
    document.getElementById('mp-waiting').classList.remove('hidden');
    document.getElementById('display-room-code').textContent = code.trim().toUpperCase();
    this.mp.joinRoom(code);
  }

  // ==================== THEMES & CAMERA ====================
  applyTheme(themeKey) {
    if (!THEMES[themeKey]) return;
    this.themeKey = themeKey;
    document.body.className = `theme-${themeKey}`;

    if (!this.scene) {
      document.querySelectorAll('.theme-chip').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.theme === themeKey);
      });
      if (this.is2DMode) this._render2DBoard();
      return;
    }

    const t = THEMES[themeKey];
    this.scene.background.setHex(t.bg);
    this.scene.fog.color.setHex(t.fogColor);
    this.ambientLight.color.setHex(t.ambient);
    this.ambientLight.intensity = t.ambientIntensity;
    this.keyLight.color.setHex(t.keyLight);
    this.keyLight.intensity = t.keyIntensity;
    this.rimLight.color.setHex(t.rimLight);
    this.rimLight.intensity = t.rimIntensity;
    this.glowLight.color.setHex(t.frameTrim);

    this.lightSqMat.color.setHex(t.lightSquare);
    this.darkSqMat.color.setHex(t.darkSquare);
    this.frameMat.color.setHex(t.boardFrame);
    this.trimMat.color.setHex(t.frameTrim);
    this.trimMat.emissive.setHex(t.frameTrim);
    this.starMat.color.setHex(t.particleColor);

    Object.assign(this.whitePieceMat, {
      color: new THREE.Color(t.whitePiece.color),
      roughness: t.whitePiece.roughness,
      metalness: t.whitePiece.metalness,
      emissive: new THREE.Color(t.whitePiece.emissive),
      emissiveIntensity: t.whitePiece.emissiveIntensity,
    });
    Object.assign(this.blackPieceMat, {
      color: new THREE.Color(t.blackPiece.color),
      roughness: t.blackPiece.roughness,
      metalness: t.blackPiece.metalness,
      emissive: new THREE.Color(t.blackPiece.emissive),
      emissiveIntensity: t.blackPiece.emissiveIntensity,
    });

    document.querySelectorAll('.theme-chip').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.theme === themeKey);
    });
    this._refreshOverlays();
  }

  _setCameraSide(color) {
    this.viewSide = color;
    if (this.topView) {
      const zSign = color === 'w' ? 0.05 : -0.05;
      this.cameraGoal = new THREE.Vector3(0, 14.5, zSign);
    } else {
      const z = color === 'w' ? 10.2 : -10.2;
      this.cameraGoal = new THREE.Vector3(0, 9.6, z);
    }
    if (this.is2DMode) {
      this._render2DBoard();
    }
  }

  _toggleTopView() {
    if (this.is2DMode) {
      this._set2DMode(false);
    }
    this.topView = !this.topView;
    const btnTop = document.getElementById('btn-top-view');
    if (btnTop) btnTop.classList.toggle('btn-active', this.topView);
    if (this.topView) {
      const zSign = this.viewSide === 'w' ? 0.05 : -0.05;
      this.cameraGoal = new THREE.Vector3(0, 14.5, zSign);
    } else {
      this._setCameraSide(this.viewSide);
    }
  }

  // ==================== EMOTES, CLOCK & HUD ====================
  _spawnFloatingEmote(emoji) {
    sound.playEmote();
    const layer = document.getElementById('emote-layer');
    for (let i = 0; i < 3; i++) {
      const el = document.createElement('div');
      el.className = 'floating-emote';
      el.textContent = emoji;
      el.style.left = `${38 + Math.random() * 24}%`;
      el.style.top = `${56 + Math.random() * 14}%`;
      el.style.animationDelay = `${i * 0.1}s`;
      layer.appendChild(el);
      setTimeout(() => el.remove(), 2300);
    }
  }

  _startClockLoop() {
    if (this.clockInterval) clearInterval(this.clockInterval);
    this.clockInterval = setInterval(() => {
      if (this.gameEnded || this.timeLimit === 0) return;
      if (this.chess.history().length === 0) return; // Clock starts after first move
      const turn = this.chess.turn();
      this.clocks[turn] = Math.max(0, this.clocks[turn] - 1);
      this._renderClocks();
      if (this.clocks[turn] === 0) {
        this._handleGameOver(turn);
      }
    }, 1000);
  }

  _formatTime(sec) {
    if (this.timeLimit === 0) return '∞';
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  }

  _renderClocks() {
    const cw = document.getElementById('clock-white');
    const cb = document.getElementById('clock-black');
    cw.textContent = this._formatTime(this.clocks.w);
    cb.textContent = this._formatTime(this.clocks.b);
    cw.classList.toggle('low', this.timeLimit > 0 && this.clocks.w <= 30);
    cb.classList.toggle('low', this.timeLimit > 0 && this.clocks.b <= 30);
  }

  _updateHUD() {
    // Mode badge & player labels
    const badge = document.getElementById('mode-badge');
    const nw = document.getElementById('name-white');
    const nb = document.getElementById('name-black');
    if (this.mode === 'ai') {
      const lvl = { easy: 'Новичок', medium: 'Любитель', hard: 'Мастер' }[this.aiLevel];
      badge.textContent = `Против ИИ (${lvl})`;
      nw.textContent = this.myColor === 'w' ? 'Белые (Вы)' : 'Белые (ИИ)';
      nb.textContent = this.myColor === 'b' ? 'Чёрные (Вы)' : 'Чёрные (ИИ)';
    } else if (this.mode === 'online') {
      badge.textContent = `Онлайн • ${this.mp.roomCode || ''}`;
      nw.textContent = this.myColor === 'w' ? 'Белые (Вы)' : 'Белые (Друг)';
      nb.textContent = this.myColor === 'b' ? 'Чёрные (Вы)' : 'Чёрные (Друг)';
    } else {
      badge.textContent = '2 игрока на 1 экране';
      nw.textContent = 'Белые (Игрок 1)';
      nb.textContent = 'Чёрные (Игрок 2)';
    }

    // Turn indicator
    const turn = this.chess.turn();
    const dot = document.getElementById('turn-dot');
    const txt = document.getElementById('turn-text');
    const box = document.getElementById('turn-status');
    dot.className = `turn-dot ${turn === 'w' ? 'white' : 'black'}`;
    if (this.aiThinking) {
      txt.textContent = 'ИИ думает...';
    } else if (this.chess.isGameOver()) {
      txt.textContent = 'Партия завершена';
    } else {
      txt.textContent = turn === 'w' ? 'Ход белых' : 'Ход чёрных';
    }
    box.classList.toggle('check', this.chess.inCheck() && !this.chess.isGameOver());

    document.getElementById('card-white').classList.toggle('active', turn === 'w' && !this.gameEnded);
    document.getElementById('card-black').classList.toggle('active', turn === 'b' && !this.gameEnded);

    this._renderClocks();
    this._renderCaptured();
    this._renderMoveHistory();
  }

  _renderCaptured() {
    const startCounts = { p: 8, n: 2, b: 2, r: 2, q: 1 };
    const current = { w: { p: 0, n: 0, b: 0, r: 0, q: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0 } };
    for (const row of this.chess.board()) {
      for (const p of row) {
        if (p && p.type !== 'k') current[p.color][p.type]++;
      }
    }

    let whiteScore = 0;
    let blackScore = 0;
    let capByWhite = '';
    let capByBlack = '';

    for (const type of ['q', 'r', 'b', 'n', 'p']) {
      const lostBlack = Math.max(0, startCounts[type] - current.b[type]);
      const lostWhite = Math.max(0, startCounts[type] - current.w[type]);
      capByWhite += PIECE_GLYPHS.b[type].repeat(lostBlack);
      capByBlack += PIECE_GLYPHS.w[type].repeat(lostWhite);
      whiteScore += lostBlack * PIECE_WEIGHT[type];
      blackScore += lostWhite * PIECE_WEIGHT[type];
    }

    const diff = whiteScore - blackScore;
    document.getElementById('captured-white').textContent = capByWhite + (diff > 0 ? ` +${diff}` : '');
    document.getElementById('captured-black').textContent = capByBlack + (diff < 0 ? ` +${-diff}` : '');
  }

  _renderMoveHistory() {
    const list = document.getElementById('move-list');
    const history = this.chess.history();
    if (history.length === 0) {
      list.innerHTML = '<div class="empty-hint">Сделайте первый ход — кликните на белую фигуру</div>';
      return;
    }
    let html = '';
    for (let i = 0; i < history.length; i += 2) {
      const num = i / 2 + 1;
      const wMove = history[i] || '';
      const bMove = history[i + 1] || '';
      html += `<div class="move-row"><span class="move-num">${num}.</span><span>${wMove}</span><span>${bMove}</span></div>`;
    }
    list.innerHTML = html;
    list.scrollTop = list.scrollHeight;
  }

  // ==================== UI BINDINGS ====================
  _openModal(id) {
    document.getElementById(id).classList.remove('hidden');
  }
  _closeModal(id) {
    document.getElementById(id).classList.add('hidden');
  }

  showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
  }

  _bindUI() {
    // Modal close buttons
    document.querySelectorAll('[data-close]').forEach((btn) => {
      btn.addEventListener('click', () => this._closeModal(btn.dataset.close));
    });

    // Top bar
    document.getElementById('btn-play-friend').addEventListener('click', () => this._openModal('modal-friend'));
    document.getElementById('btn-new-game').addEventListener('click', () => this._openModal('modal-modes'));
    document.getElementById('btn-sound').addEventListener('click', (e) => {
      sound.enabled = !sound.enabled;
      e.currentTarget.textContent = sound.enabled ? '🔊' : '🔇';
    });
    document.getElementById('btn-toggle-sidebar').addEventListener('click', () => {
      document.getElementById('sidebar').classList.toggle('collapsed');
    });

    // Themes
    document.querySelectorAll('.theme-chip').forEach((btn) => {
      btn.addEventListener('click', () => this.applyTheme(btn.dataset.theme));
    });

    // Toggles
    document.getElementById('toggle-fog').addEventListener('change', (e) => {
      this.fogOfWar = e.target.checked;
      this._refreshOverlays();
      if (this.mode === 'online' && this.mp.connected) {
        this.mp.send({ type: 'fog', enabled: this.fogOfWar });
      }
    });
    document.getElementById('toggle-threats').addEventListener('change', (e) => {
      this.threatRadar = e.target.checked;
      this._refreshOverlays();
    });
    document.getElementById('toggle-autoflip').addEventListener('change', (e) => {
      this.autoFlip = e.target.checked;
    });
    document.getElementById('toggle-particles').addEventListener('change', (e) => {
      this.particlesEnabled = e.target.checked;
    });

    // Bottom quick controls
    document.getElementById('btn-undo').addEventListener('click', () => {
      if (this.aiThinking || this.chess.history().length === 0) return;
      if (this.mode === 'ai') {
        this.chess.undo();
        if (this.chess.turn() !== this.myColor) this.chess.undo();
      } else {
        this.chess.undo();
        if (this.mode === 'online' && this.mp.connected) {
          this.mp.send({ type: 'undo' });
        }
      }
      this.gameEnded = false;
      this.lastMove = null;
      this.selectedSquare = null;
      this.legalTargets = [];
      this._clearHintArrow();
      this._syncPiecesFromChess();
      this._updateHUD();
    });

    document.getElementById('btn-flip').addEventListener('click', () => {
      const next = this.viewSide === 'w' ? 'b' : 'w';
      this._setCameraSide(next);
    });

    document.getElementById('btn-top-view').addEventListener('click', () => this._toggleTopView());

    document.getElementById('btn-2d-mode').addEventListener('click', () => {
      this._set2DMode(!this.is2DMode);
    });

    // Emotes
    document.querySelectorAll('.emote-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const emoji = btn.dataset.emote;
        this._spawnFloatingEmote(emoji);
        if (this.mode === 'online' && this.mp.connected) {
          this.mp.send({ type: 'emote', emoji });
        }
      });
    });

    // Copy PGN
    document.getElementById('btn-copy-pgn').addEventListener('click', () => {
      navigator.clipboard?.writeText(this.chess.pgn() || '').then(() => {
        this.showToast('📋 PGN скопирован!');
      });
    });

    // Promotion modal
    document.querySelectorAll('.promo-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.pendingPromotion) return;
        const { from, to } = this.pendingPromotion;
        this.pendingPromotion = null;
        this._closeModal('modal-promotion');
        this._executeMove({ from, to, promotion: btn.dataset.piece }, true);
      });
    });

    // Segmented controls helper
    const bindSegmented = (containerId, cb) => {
      const el = document.getElementById(containerId);
      el.querySelectorAll('.seg-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          el.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
          cb(btn.dataset.val);
        });
      });
    };

    let localTimeChoice = 600;
    bindSegmented('local-time-select', (v) => { localTimeChoice = parseInt(v, 10); });
    bindSegmented('mp-color-select', (v) => { this.mpColorChoice = v; });
    bindSegmented('mp-time-select', (v) => { this.mpTimeChoice = parseInt(v, 10); });

    // Mode modal buttons
    const launchMode = (cfg) => {
      if (this.mp.connected) this.mp.disconnect(true);
      this._resetMpModalToSetup();
      this.startNewGame({ ...cfg, timeLimit: localTimeChoice });
      this._closeModal('modal-modes');
    };
    document.getElementById('start-ai-easy').addEventListener('click', () => launchMode({ mode: 'ai', aiLevel: 'easy', myColor: 'w' }));
    document.getElementById('start-ai-medium').addEventListener('click', () => launchMode({ mode: 'ai', aiLevel: 'medium', myColor: 'w' }));
    document.getElementById('start-ai-hard').addEventListener('click', () => launchMode({ mode: 'ai', aiLevel: 'hard', myColor: 'w' }));
    document.getElementById('start-local').addEventListener('click', () => launchMode({ mode: 'local', myColor: 'w', autoFlip: true }));
    document.getElementById('start-online-from-modes').addEventListener('click', () => {
      this._closeModal('modal-modes');
      this._openModal('modal-friend');
    });

    // Multiplayer modal actions
    document.getElementById('btn-create-room').addEventListener('click', () => {
      const code = this.mp.createRoom({
        color: this.mpColorChoice,
        timeLimit: this.mpTimeChoice,
        fog: this.fogOfWar,
      });
      if (!code) return;
      document.getElementById('display-room-code').textContent = code;
      document.getElementById('mp-setup').classList.add('hidden');
      document.getElementById('mp-waiting').classList.remove('hidden');
    });

    document.getElementById('btn-copy-link').addEventListener('click', () => {
      const code = this.mp.roomCode;
      if (!code) return;
      const url = `${window.location.origin}${window.location.pathname}?room=${code}`;
      navigator.clipboard?.writeText(url).then(() => this.showToast('🔗 Ссылка для друга скопирована!'));
    });

    document.getElementById('btn-copy-code').addEventListener('click', () => {
      if (!this.mp.roomCode) return;
      navigator.clipboard?.writeText(this.mp.roomCode).then(() => this.showToast('📋 Код комнаты скопирован!'));
    });

    document.getElementById('btn-cancel-room').addEventListener('click', () => {
      this.mp.disconnect(true);
      this._resetMpModalToSetup();
    });

    document.getElementById('btn-join-room').addEventListener('click', () => {
      const code = document.getElementById('input-room-code').value;
      this._joinRoomUI(code);
    });

    document.getElementById('btn-mp-rematch').addEventListener('click', () => {
      if (!this.mp.connected) return;
      this.mp.send({ type: 'rematch' });
      const nextColor = this.myColor === 'w' ? 'b' : 'w';
      this.startNewGame({ mode: 'online', myColor: nextColor, timeLimit: this.timeLimit });
      this._closeModal('modal-friend');
      this._closeModal('modal-gameover');
    });

    document.getElementById('btn-mp-disconnect').addEventListener('click', () => {
      this.mp.disconnect(false);
      this._closeModal('modal-friend');
    });

    // Game over play again
    document.getElementById('btn-play-again').addEventListener('click', () => {
      this._closeModal('modal-gameover');
      if (this.mode === 'online' && this.mp.connected) {
        this.mp.send({ type: 'rematch' });
        const nextColor = this.myColor === 'w' ? 'b' : 'w';
        this.startNewGame({ mode: 'online', myColor: nextColor, timeLimit: this.timeLimit });
      } else {
        this.startNewGame({
          mode: this.mode,
          aiLevel: this.aiLevel,
          myColor: this.myColor,
          timeLimit: this.timeLimit,
          autoFlip: this.autoFlip,
        });
      }
    });
  }

  // ==================== RENDER LOOP ====================
  _onResize() {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }

  _animate() {
    requestAnimationFrame(() => this._animate());
    const dt = Math.min(0.05, this._lastTime ? (performance.now() - this._lastTime) / 1000 : 0.016);
    this._lastTime = performance.now();

    // Smooth camera transition
    if (this.cameraGoal) {
      this.camera.position.lerp(this.cameraGoal, 0.09);
      if (this.camera.position.distanceTo(this.cameraGoal) < 0.08) {
        this.cameraGoal = null;
      }
    }

    // Camera impact shake
    if (this.cameraShake > 0.005) {
      this.camera.position.x += (Math.random() - 0.5) * this.cameraShake;
      this.camera.position.y += (Math.random() - 0.5) * this.cameraShake;
      this.cameraShake *= 0.85;
    }

    this.controls.update();

    // Piece move animations
    for (let i = this.animations.length - 1; i >= 0; i--) {
      const a = this.animations[i];
      a.t += dt / a.duration;
      const p = Math.min(1, a.t);
      const ease = 1 - Math.pow(1 - p, 3);
      a.mesh.position.lerpVectors(a.from, a.to, ease);
      const arc = a.isKnight ? 1.5 : 0.24;
      a.mesh.position.y = Math.sin(p * Math.PI) * arc;
      if (p >= 1) {
        a.mesh.position.copy(a.to);
        if (a.onDone) a.onDone();
        this.animations.splice(i, 1);
      }
    }

    // Capture explosion particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.life += dt;
      pt.vel.y -= 11.5 * dt;
      pt.mesh.position.addScaledVector(pt.vel, dt);
      pt.mesh.rotation.x += pt.rot.x * dt;
      pt.mesh.rotation.y += pt.rot.y * dt;
      const s = Math.max(0.01, 1 - pt.life / pt.maxLife);
      pt.mesh.scale.setScalar(s);
      if (pt.life >= pt.maxLife) {
        this.scene.remove(pt.mesh);
        pt.mesh.material.dispose();
        this.particles.splice(i, 1);
      }
    }

    // Hint arrow gentle bobbing
    if (this.hintArrowGroup) {
      this.hintArrowGroup.position.y = 0.28 + Math.sin(performance.now() * 0.005) * 0.08;
    }

    // Slow ambient star rotation
    if (this.stars) {
      this.stars.rotation.y += dt * 0.03;
    }

    this.renderer.render(this.scene, this.camera);
  }
}

new Chess3DApp();
