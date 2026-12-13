(function () {
  'use strict';

  /* =========================================================================
   * Referencias DOM y estado global
   * ========================================================================= */
  var stage = document.getElementById('stage');
  var particlesCanvas = document.getElementById('particles-canvas');
  var lilyCanvas = document.getElementById('lily-canvas');
  var pCtx = particlesCanvas.getContext('2d', { alpha: true });
  var lCtx = lilyCanvas.getContext('2d', { alpha: true });

  var startOverlay = document.getElementById('start-overlay');
  var startBtn = document.getElementById('start-btn');
  var controlsBar = document.getElementById('controls-bar');
  var pauseBtn = document.getElementById('pause-btn');
  var restartBtn = document.getElementById('restart-btn');
  var timeDisplay = document.getElementById('time-display');
  var audioFallbackLabel = document.getElementById('audio-fallback-label');
  var audioFileInput = document.getElementById('audio-file-input');

  var lyricTextEl = document.getElementById('lyric-text');
  var audio = document.getElementById('audio-player');

  var markerToggleBtn = document.getElementById('marker-toggle-btn');
  var markerPanel = document.getElementById('marker-panel');
  var markerCloseBtn = document.getElementById('marker-close-btn');
  var markerNextVerseEl = document.getElementById('marker-next-verse');
  var markerProgressEl = document.getElementById('marker-progress');
  var markerLastTimeEl = document.getElementById('marker-last-time');
  var markerTapBtn = document.getElementById('marker-tap-btn');
  var markerUndoBtn = document.getElementById('marker-undo-btn');
  var markerResetBtn = document.getElementById('marker-reset-btn');
  var markerCopyBtn = document.getElementById('marker-copy-btn');
  var markerOutputEl = document.getElementById('marker-output');

  var ANCHOR_Y = 0.19; // Punto superior exacto donde culmina el tallo y nace la flor

  var state = {
    started: false,
    paused: false,
    markerMode: false,
    reducedMotion: false,
    width: window.innerWidth || 360,
    height: window.innerHeight || 640,
    dpr: 1,
    maxDpr: 2,
    tier: 'high',
    particleCount: 68,
    activeParticles: 68,
    petalNU: 13,
    petalNV: 6,
    tubeSides: 8,
    stemRings: 13,
    lastFrameTime: 0,
    avgDt: 0.0167,
    slowFrames: 0,
    rotationAngle: 0.35,
    ambientClock: 0,
    lastDisplayedSec: -1,
    activeLyricIndex: -2,
    lyricHidden: true,
    lyricSteadyCached: false,
    audioFailed: false,
    fallbackObjectUrl: null
  };

  /* =========================================================================
   * Utilidades matemáticas suaves (sin saltos)
   * ========================================================================= */
  function clamp(v, min, max) {
    return v < min ? min : (v > max ? max : v);
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function smoothstep(edge0, edge1, x) {
    var t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
  }

  function smootherstep(edge0, edge1, x) {
    var t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * t * (t * (t * 6 - 15) + 10);
  }

  function easeOutCubic(t) {
    var inv = 1 - clamp(t, 0, 1);
    return 1 - inv * inv * inv;
  }

  function formatTime(sec) {
    if (!isFinite(sec) || sec < 0) sec = 0;
    var total = Math.floor(sec);
    var m = Math.floor(total / 60);
    var s = total % 60;
    return m + ':' + (s < 10 ? '0' + s : s);
  }

  /* =========================================================================
   * Detección de rendimiento y escalado adaptativo
   * ========================================================================= */
  function applyTierSettings(tier) {
    state.tier = tier;
    if (tier === 'low') {
      state.particleCount = 24;
      state.activeParticles = 24;
      state.petalNU = 9;
      state.petalNV = 4;
      state.tubeSides = 6;
      state.stemRings = 9;
      state.maxDpr = 1.25;
    } else if (tier === 'medium') {
      state.particleCount = 44;
      state.activeParticles = 44;
      state.petalNU = 11;
      state.petalNV = 6;
      state.tubeSides = 7;
      state.stemRings = 11;
      state.maxDpr = 1.6;
    } else {
      state.particleCount = 68;
      state.activeParticles = 68;
      state.petalNU = 13;
      state.petalNV = 6;
      state.tubeSides = 8;
      state.stemRings = 13;
      state.maxDpr = 2.0;
    }
  }

  function detectDeviceTier() {
    var cores = navigator.hardwareConcurrency || 4;
    var mem = navigator.deviceMemory || 4;
    var smallScreen = Math.min(window.innerWidth, window.innerHeight) < 520;
    var coarse = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
    state.reducedMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

    if (state.reducedMotion || cores <= 2 || mem <= 2) {
      applyTierSettings('low');
    } else if (coarse || smallScreen || cores <= 4 || mem <= 4) {
      applyTierSettings('medium');
    } else {
      applyTierSettings('high');
    }
  }

  var camCache = {
    cx: 180,
    cy: 300,
    scale: 120,
    focal: 4.5,
    camDist: 4.7,
    pitch: -0.34,
    cosP: Math.cos(-0.34),
    sinP: Math.sin(-0.34),
    lookY: -0.18
  };

  function updateCameraCache() {
    var w = state.width;
    var h = state.height;
    var minDim = Math.min(w, h);
    var isLandscapeShort = w > h && h < 540;
    camCache.cx = w * 0.5;
    camCache.cy = h * (isLandscapeShort ? 0.47 : 0.455);
    camCache.scale = minDim * (isLandscapeShort ? 0.25 : 0.258);
  }

  function resizeCanvases() {
    state.width = window.innerWidth || document.documentElement.clientWidth || 360;
    state.height = window.innerHeight || document.documentElement.clientHeight || 640;
    state.dpr = Math.min(window.devicePixelRatio || 1, state.maxDpr);

    particlesCanvas.width = Math.round(state.width * state.dpr);
    particlesCanvas.height = Math.round(state.height * state.dpr);
    lilyCanvas.width = Math.round(state.width * state.dpr);
    lilyCanvas.height = Math.round(state.height * state.dpr);

    pCtx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
    lCtx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
    updateCameraCache();
  }

  /* =========================================================================
   * Sprites pre-renderizados en memoria (evita crear degradados cada cuadro)
   * ========================================================================= */
  var glowSprite = null;
  var heartSprites = [];
  var sparkleSprites = [];

  function buildCachedSprites() {
    // 1. Sprite de resplandor ambiental rosa detrás del lirio
    var gCanvas = document.createElement('canvas');
    gCanvas.width = 256;
    gCanvas.height = 256;
    var gCtx = gCanvas.getContext('2d');
    var grad = gCtx.createRadialGradient(128, 128, 6, 128, 128, 128);
    grad.addColorStop(0, 'rgba(244, 114, 182, 0.34)');
    grad.addColorStop(0.42, 'rgba(190, 24, 93, 0.14)');
    grad.addColorStop(0.76, 'rgba(131, 24, 67, 0.04)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    gCtx.fillStyle = grad;
    gCtx.fillRect(0, 0, 256, 256);
    glowSprite = gCanvas;

    // 2. Sprites de corazones y destellos en 3 matices rosas
    var tones = [
      { r: 244, g: 114, b: 182 },
      { r: 249, g: 156, b: 206 },
      { r: 255, g: 192, b: 226 }
    ];

    heartSprites = [];
    sparkleSprites = [];

    for (var i = 0; i < tones.length; i++) {
      var t = tones[i];

      // Corazón
      var hc = document.createElement('canvas');
      hc.width = 64;
      hc.height = 64;
      var hctx = hc.getContext('2d');
      hctx.translate(32, 32);
      var s = 13.5;
      hctx.beginPath();
      hctx.moveTo(0, s * 0.85);
      hctx.bezierCurveTo(-s * 1.45, -s * 0.1, -s * 0.9, -s * 1.25, 0, -s * 0.42);
      hctx.bezierCurveTo(s * 0.9, -s * 1.25, s * 1.45, -s * 0.1, 0, s * 0.85);
      hctx.closePath();
      hctx.fillStyle = 'rgba(' + t.r + ',' + t.g + ',' + t.b + ', 0.94)';
      hctx.fill();
      hctx.strokeStyle = 'rgba(255, 232, 244, 0.35)';
      hctx.lineWidth = 1.4;
      hctx.stroke();
      heartSprites.push(hc);

      // Destello con halo suave integrado
      var sc = document.createElement('canvas');
      sc.width = 64;
      sc.height = 64;
      var sctx = sc.getContext('2d');
      sctx.translate(32, 32);
      var halo = sctx.createRadialGradient(0, 0, 1, 0, 0, 26);
      halo.addColorStop(0, 'rgba(' + t.r + ',' + Math.min(255, t.g + 24) + ',' + Math.min(255, t.b + 16) + ', 0.36)');
      halo.addColorStop(1, 'rgba(249, 168, 212, 0)');
      sctx.fillStyle = halo;
      sctx.beginPath();
      sctx.arc(0, 0, 26, 0, Math.PI * 2);
      sctx.fill();

      var rad = 16;
      var inner = rad * 0.22;
      sctx.beginPath();
      sctx.moveTo(0, -rad);
      sctx.quadraticCurveTo(inner * 0.6, -inner * 0.6, rad, 0);
      sctx.quadraticCurveTo(inner * 0.6, inner * 0.6, 0, rad);
      sctx.quadraticCurveTo(-inner * 0.6, inner * 0.6, -rad, 0);
      sctx.quadraticCurveTo(-inner * 0.6, -inner * 0.6, 0, -rad);
      sctx.closePath();
      sctx.fillStyle = 'rgba(255,' + Math.min(255, t.g + 42) + ',' + Math.min(255, t.b + 24) + ', 0.96)';
      sctx.fill();
      sparkleSprites.push(sc);
    }
  }

  /* =========================================================================
   * Sistema de partículas optimizado (sin asignaciones por cuadro)
   * ========================================================================= */
  var particles = [];

  function resetParticle(p, randomY) {
    var depth = 0.2 + Math.random() * 0.8;
    var isHeart = Math.random() < 0.42;
    p.x = Math.random() * state.width;
    p.y = randomY ? Math.random() * state.height : state.height + 20 + Math.random() * 55;
    p.depth = depth;
    p.isHeart = isHeart;
    p.size = isHeart ? lerp(4.4, 13.5, depth) : lerp(3.0, 9.2, depth);
    p.vx = (Math.random() - 0.5) * 10 * depth;
    p.vy = -lerp(7, 23, depth);
    p.swayPhase = Math.random() * Math.PI * 2;
    p.swayAmp = lerp(6, 20, depth);
    p.rot = (Math.random() - 0.5) * 0.55;
    p.rotSpeed = (Math.random() - 0.5) * 0.32;
    p.twinklePhase = Math.random() * Math.PI * 2;
    p.twinkleSpeed = 1.2 + Math.random() * 2.1;
    p.toneIdx = Math.floor(Math.random() * 3);
    return p;
  }

  function initParticles() {
    particles.length = 0;
    for (var i = 0; i < state.particleCount; i++) {
      particles.push(resetParticle({}, true));
    }
  }

  function updateAndDrawParticles(dt, elapsed) {
    pCtx.clearRect(0, 0, state.width, state.height);
    if (!state.started) return;

    var fadeIn = smoothstep(0.0, 2.2, elapsed);
    var cx = state.width * 0.5;
    var cy = state.height * 0.48;
    var safeRadius = Math.min(state.width, state.height) * 0.34;
    var count = Math.min(state.activeParticles, particles.length);

    for (var i = 0; i < count; i++) {
      var p = particles[i];
      if (!state.paused) {
        p.y += p.vy * dt;
        p.x += (p.vx + Math.sin(state.ambientClock * 0.7 + p.swayPhase) * p.swayAmp * 0.22) * dt;
        p.rot += p.rotSpeed * dt;
      }

      if (p.y < -36) {
        resetParticle(p, false);
      }
      if (p.x < -30) p.x = state.width + 25;
      if (p.x > state.width + 30) p.x = -25;

      var dx = p.x - cx;
      var dy = p.y - cy;
      var dist = Math.sqrt(dx * dx + dy * dy);
      var centerMask = lerp(0.15, 1.0, smoothstep(safeRadius * 0.35, safeRadius * 1.15, dist));

      var twinkle = 0.65 + 0.35 * Math.sin(state.ambientClock * p.twinkleSpeed + p.twinklePhase);
      var alpha = lerp(0.18, 0.62, p.depth) * twinkle * centerMask * fadeIn;
      if (alpha < 0.02) continue;

      var sprite = p.isHeart ? heartSprites[p.toneIdx] : sparkleSprites[p.toneIdx];
      var drawSize = p.isHeart ? p.size * 2.1 : p.size * 3.1;
      var half = drawSize * 0.5;

      pCtx.globalAlpha = alpha;
      if (p.isHeart && Math.abs(p.rot) > 0.02) {
        var c = Math.cos(p.rot);
        var s = Math.sin(p.rot);
        pCtx.setTransform(c * state.dpr, s * state.dpr, -s * state.dpr, c * state.dpr, p.x * state.dpr, p.y * state.dpr);
        pCtx.drawImage(sprite, -half, -half, drawSize, drawSize);
        pCtx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
      } else {
        pCtx.drawImage(sprite, p.x - half, p.y - half, drawSize, drawSize);
      }
    }
    pCtx.globalAlpha = 1;
  }

  /* =========================================================================
   * Pool de primitivas 3D y mallas pre-asignadas (cero basura en GC por cuadro)
   * ========================================================================= */
  var MAX_PRIMS = 2200;
  var primPool = new Array(MAX_PRIMS);
  var activeDrawList = new Array(MAX_PRIMS);
  var drawCount = 0;

  for (var pi = 0; pi < MAX_PRIMS; pi++) {
    primPool[pi] = {
      type: 0, // 1: quad, 2: line, 3: dot, 4: anther
      z: 0,
      x0: 0, y0: 0,
      x1: 0, y1: 0,
      x2: 0, y2: 0,
      x3: 0, y3: 0,
      width: 1,
      r: 1,
      alpha: 1,
      color: '',
      stroke: ''
    };
  }

  function allocPrim() {
    if (drawCount >= MAX_PRIMS) return null;
    var item = primPool[drawCount];
    activeDrawList[drawCount] = item;
    drawCount++;
    return item;
  }

  function comparePrimsBackToFront(a, b) {
    return b.z - a.z;
  }

  // Buffers reutilizables para malla de cada pétalo (máximo 14 x 8 -> 15 x 9 = 135 vértices)
  var MAX_GRID = 160;
  var gridWX = new Float64Array(MAX_GRID);
  var gridWY = new Float64Array(MAX_GRID);
  var gridWZ = new Float64Array(MAX_GRID);
  var gridSX = new Float64Array(MAX_GRID);
  var gridSY = new Float64Array(MAX_GRID);
  var gridP = new Float64Array(MAX_GRID);

  // Buffers reutilizables para anillos tubulares de tallo y receptáculo (máx 20 anillos x 8 lados)
  var MAX_TUBE_VERTS = 192;
  var tubeWX = new Float64Array(MAX_TUBE_VERTS);
  var tubeWY = new Float64Array(MAX_TUBE_VERTS);
  var tubeWZ = new Float64Array(MAX_TUBE_VERTS);
  var tubeSX = new Float64Array(MAX_TUBE_VERTS);
  var tubeSY = new Float64Array(MAX_TUBE_VERTS);

  // Buffers de espina para sépalos externos y pétalos internos
  var MAX_SPINE = 20;
  var outerSpineR = new Float64Array(MAX_SPINE);
  var outerSpineY = new Float64Array(MAX_SPINE);
  var outerSpineT = new Float64Array(MAX_SPINE);
  var innerSpineR = new Float64Array(MAX_SPINE);
  var innerSpineY = new Float64Array(MAX_SPINE);
  var innerSpineT = new Float64Array(MAX_SPINE);

  // Objetos temporales reutilizables para evitar crear { x, y, z }
  var tmpPt = { x: 0, y: 0, z: 0 };
  var tmpAnchor = { x: 0, y: ANCHOR_Y, z: 0 };
  var tmpProjA = { wx: 0, wy: 0, wz: 0, sx: 0, sy: 0, persp: 1 };
  var tmpProjB = { wx: 0, wy: 0, wz: 0, sx: 0, sy: 0, persp: 1 };
  var tmpProjC = { wx: 0, wy: 0, wz: 0, sx: 0, sy: 0, persp: 1 };
  var tmpProjD = { wx: 0, wy: 0, wz: 0, sx: 0, sy: 0, persp: 1 };
  var tmpSpineSample = { r: 0, y: 0, theta: 0 };

  // Motas deterministas en la cara interna de cada pétalo
  var petalFreckles = [];
  (function buildFreckles() {
    var seed = 4219;
    function rand() {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    }
    for (var p = 0; p < 6; p++) {
      var list = [];
      for (var k = 0; k < 24; k++) {
        var u = 0.15 + rand() * 0.47;
        var v = (rand() * 2 - 1) * 0.56;
        if (Math.abs(v) < 0.075) v += (v >= 0 ? 0.085 : -0.085);
        list.push({
          u: u,
          v: v,
          size: 0.72 + rand() * 1.15,
          dark: rand() > 0.42
        });
      }
      petalFreckles.push(list);
    }
  })();

  /* =========================================================================
   * Modelo 3D Unificado del Lirio (mismo eje, anclaje, rotación y perspectiva)
   * ========================================================================= */
  // Luces normalizadas fijas en espacio de cámara (la flor responde al girar 360°)
  var KEY_LX = -0.46, KEY_LY = 0.70, KEY_LZ = -0.545;
  var FILL_LX = 0.56, FILL_LY = -0.25, FILL_LZ = -0.788;
  var RIM_LX = 0.34, RIM_LY = 0.44, RIM_LZ = 0.831;
  // Vector medio H entre KEY_LIGHT y vista (0, 0, -1) para brillo especular sedoso
  var HALF_LX = -0.258, HALF_LY = 0.393, HALF_LZ = -0.883;

  // Variables de transformación compartidas por TODAS las piezas en cada cuadro
  var frameCosY = 1;
  var frameSinY = 0;
  var frameSwayX = 0;
  var frameSwayZ = 0;

  function projectModelPoint(x, y, z, out) {
    // 1. Giro continuo alrededor del mismo eje Y del modelo
    var x1 = x * frameCosY - z * frameSinY;
    var z1 = x * frameSinY + z * frameCosY;
    var y1 = y - camCache.lookY;

    // 2. Brisa orgánica suave continua en función de la altura y (idéntica en uniones)
    var hFactor = smoothstep(-1.56, 0.95, y);
    x1 += frameSwayX * hFactor;
    z1 += frameSwayZ * hFactor;

    // 3. Inclinación de cámara y proyección perspectiva única
    var wy = y1 * camCache.cosP - z1 * camCache.sinP;
    var z2 = y1 * camCache.sinP + z1 * camCache.cosP;
    var wz = camCache.camDist + z2;
    var persp = camCache.focal / (wz > 0.8 ? wz : 0.8);

    out.wx = x1;
    out.wy = wy;
    out.wz = wz;
    out.persp = persp;
    out.sx = camCache.cx + x1 * persp * camCache.scale;
    out.sy = camCache.cy - wy * persp * camCache.scale;
  }

  // Curva orgánica del tallo que converge analíticamente a (0, ANCHOR_Y, 0) con tangente vertical en s = 1
  function evalStemCenter(s, out) {
    var u = 1 - s;
    var bend = u * u;
    out.x = Math.sin(s * Math.PI * 0.92 + 0.15) * 0.115 * bend;
    out.y = lerp(-1.56, ANCHOR_Y, s);
    out.z = (Math.cos(s * Math.PI * 0.85) - 1) * 0.055 * bend;
  }

  function evalStemRadius(s) {
    return lerp(0.0285, 0.021, s);
  }

  // Perfil del receptáculo / cáliz que une el final del tallo con la base de los pétalos
  function evalReceptacleProfile(t, stemTopRadius, recepGrow) {
    var swell = Math.sin(t * Math.PI * 0.8) * 0.018 * recepGrow;
    return lerp(stemTopRadius, lerp(stemTopRadius * 1.05, 0.041, recepGrow), t) + swell * (1 - 0.32 * t);
  }

  function shadePetalQuad(u, absV, nx, ny, nz, isOuterSide, isOuterTepal) {
    var ndl = nx * KEY_LX + ny * KEY_LY + nz * KEY_LZ;
    if (ndl < 0) ndl = 0;

    var fill = nx * FILL_LX + ny * FILL_LY + nz * FILL_LZ;
    if (fill < 0) fill = 0;

    var rim = nx * RIM_LX + ny * RIM_LY + nz * RIM_LZ;
    rim = rim > 0 ? rim * rim * 0.30 : 0;

    var specDot = nx * HALF_LX + ny * HALF_LY + nz * HALF_LZ;
    var spec = 0;
    if (specDot > 0) {
      var s2 = specDot * specDot;
      var s4 = s2 * s2;
      spec = s4 * s4 * s2 * (isOuterSide ? 0.12 : 0.22); // exponente 10 sedoso
    }

    var light = 0.38 + ndl * 0.56 + fill * 0.14 + rim;

    // Gradiente anatómico rosa del lirio
    var r, g, b;
    if (u < 0.085) {
      var tb = u / 0.085;
      r = lerp(178, 174, tb);
      g = lerp(204, 38, tb);
      b = lerp(148, 98, tb);
    } else if (u < 0.35) {
      var t1 = (u - 0.085) / 0.265;
      r = lerp(174, 236, t1);
      g = lerp(38, 72, t1);
      b = lerp(98, 153, t1);
    } else if (u < 0.78) {
      var t2 = (u - 0.35) / 0.43;
      r = lerp(236, 250, t2);
      g = lerp(72, 168, t2);
      b = lerp(153, 214, t2);
    } else {
      var t3 = (u - 0.78) / 0.22;
      r = lerp(250, 255, t3);
      g = lerp(168, 234, t3);
      b = lerp(214, 246, t3);
    }

    // Borde delicado blanco-rosado
    var edgeFactor = smoothstep(0.58, 1.0, absV);
    r = lerp(r, 255, edgeFactor * 0.72);
    g = lerp(g, 230, edgeFactor * 0.76);
    b = lerp(b, 243, edgeFactor * 0.72);

    if (isOuterSide) {
      light *= 0.91;
      r = lerp(r, 245, 0.22);
      g = lerp(g, 162, 0.18);
      b = lerp(b, 204, 0.20);
      if (isOuterTepal && u < 0.22) {
        // Matiz cálido verdoso-rosado suave en la base exterior del sépalo
        var calyxBlend = (1 - u / 0.22) * 0.28;
        r = lerp(r, 150, calyxBlend);
        g = lerp(g, 168, calyxBlend);
        b = lerp(b, 126, calyxBlend);
      }
    }

    var rf = clamp(Math.round(r * light + spec * 255), 0, 255);
    var gf = clamp(Math.round(g * light + spec * 235), 0, 255);
    var bf = clamp(Math.round(b * light + spec * 245), 0, 255);

    return 'rgb(' + rf + ',' + gf + ',' + bf + ')';
  }

  function buildPetalSpineArrays(nu, isOuterTepal, openFactor, budGrow, baseRadius, baseY, outR, outY, outT) {
    var length = (isOuterTepal ? 1.03 : 1.08) * lerp(0.16, 1.0, budGrow);
    var baseFlare = isOuterTepal ? 0.64 : 0.49;
    var recurve = isOuterTepal ? 1.38 : 1.18;
    // En capullo los sépalos externos abrazan por fuera a los pétalos internos sin cruzarse
    var budBelly = isOuterTepal ? 0.245 : 0.195;

    var r = baseRadius;
    var y = baseY;
    var ds = length / nu;

    outR[0] = r;
    outY[0] = y;
    outT[0] = lerp(budBelly, baseFlare, openFactor);

    for (var i = 1; i <= nu; i++) {
      var uMid = (i - 0.5) / nu;
      var budTheta = budBelly * Math.cos(uMid * Math.PI);
      var openTheta = baseFlare + recurve * Math.pow(uMid, 1.35);
      var theta = lerp(budTheta, openTheta, openFactor);
      r += ds * Math.sin(theta);
      y += ds * Math.cos(theta);
      outR[i] = r;
      outY[i] = y;
      outT[i] = theta;
    }
  }

  function sampleSpineArrays(nu, spineR, spineY, spineT, uVal, out) {
    var fIdx = clamp(uVal, 0, 1) * nu;
    var i0 = Math.floor(fIdx);
    var i1 = i0 < nu ? i0 + 1 : nu;
    var frac = fIdx - i0;
    out.r = lerp(spineR[i0], spineR[i1], frac);
    out.y = lerp(spineY[i0], spineY[i1], frac);
    out.theta = lerp(spineT[i0], spineT[i1], frac);
  }

  function evalPetalVertex(anchorX, anchorZ, spR, spY, spTheta, u, v, isOuterTepal, cosA, sinA, openFactor, budGrow, out) {
    var maxWidth = (isOuterTepal ? 0.295 : 0.365) * lerp(0.30, 1.0, budGrow);
    var absV = Math.abs(v);

    // Silueta lanceolada natural con uña basal que envuelve el receptáculo
    var uClamped = clamp(u, 0.001, 0.999);
    var blade = Math.pow(Math.sin(Math.PI * Math.pow(uClamped, 0.71)), 0.76) * (1 - 0.11 * u);
    var clawMin = 0.022 * lerp(0.45, 1.0, budGrow) * (1 - smoothstep(0.0, 0.18, u));
    var halfW = maxWidth * blade + clawMin;

    // Volumen transversal: acanaladura basal, acolchado carnoso en cada mitad, nervadura central y borde ondulado
    var cupDepth = lerp(0.056, 0.035, openFactor) * (1 - u * 0.22);
    var cushion = Math.sin(absV * Math.PI) * 0.017 * openFactor * smoothstep(0.08, 0.35, u);
    var midribRidge = (1 - smoothstep(0.0, 0.19, absV)) * lerp(0.009, 0.024, openFactor);
    var ruffleAmp = isOuterTepal ? 0.013 : 0.020;
    var ruffle = Math.sin(u * 14.5 + (isOuterTepal ? 0.2 : 1.7)) * ruffleAmp * Math.pow(absV, 2.2) * openFactor;

    var localLat = v * halfW;
    var localNormalOffset = -cupDepth * Math.pow(absV, 2.1) + cushion + midribRidge + ruffle;

    var tangentAngle = clamp(spTheta, -0.45, 2.35);
    var r = spR + localNormalOffset * Math.cos(tangentAngle);
    var y = spY - localNormalOffset * Math.sin(tangentAngle);

    // Anclado exactamente sobre (anchorX, anchorZ) del final del tallo
    out.x = anchorX + r * cosA - localLat * sinA;
    out.y = y;
    out.z = anchorZ + r * sinA + localLat * cosA;
  }

  function pushTubeRingQuads(ringAOffset, ringBOffset, sides, rCol0, gCol0, bCol0, rCol1, gCol1, bCol1) {
    for (var k = 0; k < sides; k++) {
      var kNext = (k + 1) % sides;
      var i00 = ringAOffset + k;
      var i01 = ringAOffset + kNext;
      var i11 = ringBOffset + kNext;
      var i10 = ringBOffset + k;

      var ax = tubeWX[i00], ay = tubeWY[i00], az = tubeWZ[i00];
      var bx = tubeWX[i01] - ax, by = tubeWY[i01] - ay, bz = tubeWZ[i01] - az;
      var dx = tubeWX[i10] - ax, dy = tubeWY[i10] - ay, dz = tubeWZ[i10] - az;

      // Normal exterior del cilindro/cáliz: cross(B - A, D - A)
      var nx = by * dz - bz * dy;
      var ny = bz * dx - bx * dz;
      var nz = bx * dy - by * dx;

      // Back-face culling exacto en perspectiva (solo caras visibles hacia el ojo en el origen)
      var cx = (ax + tubeWX[i01] + tubeWX[i11] + tubeWX[i10]) * 0.25;
      var cy = (ay + tubeWY[i01] + tubeWY[i11] + tubeWY[i10]) * 0.25;
      var cz = (az + tubeWZ[i01] + tubeWZ[i11] + tubeWZ[i10]) * 0.25;

      if (nx * cx + ny * cy + nz * cz >= 0.0005) continue;

      var nLen = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      nx /= nLen; ny /= nLen; nz /= nLen;

      var ndl = nx * KEY_LX + ny * KEY_LY + nz * KEY_LZ;
      if (ndl < 0) ndl = 0;
      var rim = nx * RIM_LX + ny * RIM_LY + nz * RIM_LZ;
      rim = rim > 0 ? rim * rim * 0.24 : 0;
      var specDot = nx * HALF_LX + ny * HALF_LY + nz * HALF_LZ;
      var spec = specDot > 0 ? Math.pow(specDot, 10) * 0.14 : 0;

      var lit = 0.40 + ndl * 0.54 + rim;
      var cr = clamp(Math.round(((rCol0 + rCol1) * 0.5) * lit + spec * 190), 0, 255);
      var cg = clamp(Math.round(((gCol0 + gCol1) * 0.5) * lit + spec * 230), 0, 255);
      var cb = clamp(Math.round(((bCol0 + bCol1) * 0.5) * lit + spec * 195), 0, 255);
      var colStr = 'rgb(' + cr + ',' + cg + ',' + cb + ')';

      var prim = allocPrim();
      if (!prim) return;
      prim.type = 1;
      prim.z = cz;
      prim.x0 = tubeSX[i00]; prim.y0 = tubeSY[i00];
      prim.x1 = tubeSX[i01]; prim.y1 = tubeSY[i01];
      prim.x2 = tubeSX[i11]; prim.y2 = tubeSY[i11];
      prim.x3 = tubeSX[i10]; prim.y3 = tubeSY[i10];
      prim.color = colStr;
      prim.stroke = colStr;
    }
  }

  // Especificación fija de las 5 hojas verdes discretas
  var LEAF_SPECS = [
    { s: 0.22, az: 0.32, len: 0.64, w: 0.092, delay: 0.00 },
    { s: 0.36, az: 2.48, len: 0.68, w: 0.098, delay: 0.14 },
    { s: 0.50, az: 4.52, len: 0.61, w: 0.088, delay: 0.28 },
    { s: 0.64, az: 1.38, len: 0.55, w: 0.080, delay: 0.42 },
    { s: 0.78, az: 3.66, len: 0.46, w: 0.070, delay: 0.56 }
  ];

  function renderLily3D(elapsed) {
    lCtx.clearRect(0, 0, state.width, state.height);
    if (!state.started) return;

    // Curvas C2 continuas y graduales para una formación fluida sin saltos (~15 s)
    var stemGrow = smootherstep(0.0, 4.0, elapsed);
    var leafGrow = smootherstep(1.8, 6.9, elapsed);
    var recepGrow = smootherstep(3.0, 6.8, elapsed);
    var budGrow = smootherstep(3.6, 8.6, elapsed);
    var outerOpen = smootherstep(7.4, 14.2, elapsed);
    var innerOpen = smootherstep(8.2, 15.0, elapsed);
    var stamenGrow = smootherstep(8.5, 14.8, elapsed);
    var overallOpen = (outerOpen + innerOpen) * 0.5;

    // Estado de transformación compartido por TODO el modelo 3D en este cuadro
    var rotY = state.rotationAngle;
    frameCosY = Math.cos(rotY);
    frameSinY = Math.sin(rotY);
    var swayScale = state.reducedMotion ? 0 : 1;
    frameSwayX = Math.sin(state.ambientClock * 0.62) * 0.028 * swayScale;
    frameSwayZ = Math.cos(state.ambientClock * 0.49) * 0.024 * swayScale;

    // Punto de anclaje único: la punta exacta del tallo en el instante actual
    evalStemCenter(stemGrow, tmpAnchor);
    var anchorX = tmpAnchor.x;
    var anchorY = tmpAnchor.y;
    var anchorZ = tmpAnchor.z;
    var stemTipRadius = evalStemRadius(stemGrow);

    // Resplandor suave pre-renderizado detrás de la flor (anclado al mismo eje 3D)
    if (budGrow > 0.005 && glowSprite) {
      projectModelPoint(anchorX, anchorY + 0.28 * budGrow, anchorZ, tmpProjA);
      var glowRadius = camCache.scale * lerp(0.55, 1.88, overallOpen) * budGrow;
      lCtx.globalAlpha = 0.78 * budGrow;
      lCtx.drawImage(
        glowSprite,
        tmpProjA.sx - glowRadius,
        tmpProjA.sy - glowRadius,
        glowRadius * 2,
        glowRadius * 2
      );
      lCtx.globalAlpha = 1;
    }

    drawCount = 0;
    var sides = state.tubeSides;

    // 1. TALLO VOLUMÉTRICO 3D (malla cilíndrica iluminada)
    if (stemGrow > 0.005) {
      var sRings = state.stemRings;
      for (var sr = 0; sr <= sRings; sr++) {
        var sVal = (sr / sRings) * stemGrow;
        evalStemCenter(sVal, tmpPt);
        var rad = evalStemRadius(sVal);
        var baseOffset = sr * sides;

        for (var k = 0; k < sides; k++) {
          var phi = (k / sides) * Math.PI * 2;
          var vx = tmpPt.x + rad * Math.cos(phi);
          var vz = tmpPt.z + rad * Math.sin(phi);
          projectModelPoint(vx, tmpPt.y, vz, tmpProjA);

          var vIdx = baseOffset + k;
          tubeWX[vIdx] = tmpProjA.wx;
          tubeWY[vIdx] = tmpProjA.wy;
          tubeWZ[vIdx] = tmpProjA.wz;
          tubeSX[vIdx] = tmpProjA.sx;
          tubeSY[vIdx] = tmpProjA.sy;
        }
      }

      for (var sr2 = 0; sr2 < sRings; sr2++) {
        var t0 = sr2 / sRings;
        var t1 = (sr2 + 1) / sRings;
        pushTubeRingQuads(
          sr2 * sides,
          (sr2 + 1) * sides,
          sides,
          lerp(28, 44, t0), lerp(74, 108, t0), lerp(38, 52, t0),
          lerp(28, 44, t1), lerp(74, 108, t1), lerp(38, 52, t1)
        );
      }
    }

    // 2. BASE / RECEPTÁCULO 3D (unión continua entre el final del tallo y la flor)
    var recepHeight = 0.068 * recepGrow;
    var recepTopRadius = evalReceptacleProfile(1.0, stemTipRadius, recepGrow);

    if (recepGrow > 0.01 && stemGrow > 0.02) {
      var rRings = 4;
      for (var rr = 0; rr <= rRings; rr++) {
        var rt = rr / rRings;
        // En rt = 0 comparte EXACTAMENTE (anchorX, anchorY, anchorZ) y stemTipRadius del último anillo del tallo
        var rRad = evalReceptacleProfile(rt, stemTipRadius, recepGrow);
        var rY = anchorY + rt * recepHeight;
        var rOffset = rr * sides;

        for (var rk = 0; rk < sides; rk++) {
          var rPhi = (rk / sides) * Math.PI * 2;
          projectModelPoint(
            anchorX + rRad * Math.cos(rPhi),
            rY,
            anchorZ + rRad * Math.sin(rPhi),
            tmpProjA
          );
          var rvIdx = rOffset + rk;
          tubeWX[rvIdx] = tmpProjA.wx;
          tubeWY[rvIdx] = tmpProjA.wy;
          tubeWZ[rvIdx] = tmpProjA.wz;
          tubeSX[rvIdx] = tmpProjA.sx;
          tubeSY[rvIdx] = tmpProjA.sy;
        }
      }

      for (var rr2 = 0; rr2 < rRings; rr2++) {
        var u0 = rr2 / rRings;
        var u1 = (rr2 + 1) / rRings;
        // Transición cromática suave desde el verde del tallo al cáliz rosado-néctar
        var mix0 = smoothstep(0.25, 1.0, u0) * budGrow;
        var mix1 = smoothstep(0.25, 1.0, u1) * budGrow;
        pushTubeRingQuads(
          rr2 * sides,
          (rr2 + 1) * sides,
          sides,
          lerp(44, 152, mix0), lerp(108, 74, mix0), lerp(52, 92, mix0),
          lerp(44, 152, mix1), lerp(108, 74, mix1), lerp(52, 92, mix1)
        );
      }
    }

    // 3. HOJAS VERDES DISCRETAS (ancladas directamente a la pared del tallo)
    if (leafGrow > 0.01) {
      var leafSegs = state.tier === 'low' ? 5 : 7;
      for (var lf = 0; lf < LEAF_SPECS.length; lf++) {
        var spec = LEAF_SPECS[lf];
        if (stemGrow <= spec.s + 0.02) continue;

        var stemAttachReady = smoothstep(spec.s, Math.min(1, spec.s + 0.14), stemGrow);
        var lfProgress = smoothstep(spec.delay, 1.0, leafGrow) * stemAttachReady;
        if (lfProgress <= 0.02) continue;

        evalStemCenter(spec.s, tmpPt);
        var attachRad = evalStemRadius(spec.s) * 0.85;
        var cosAz = Math.cos(spec.az);
        var sinAz = Math.sin(spec.az);
        var baseLX = tmpPt.x + attachRad * cosAz;
        var baseLY = tmpPt.y;
        var baseLZ = tmpPt.z + attachRad * sinAz;
        var lLen = spec.len * easeOutCubic(lfProgress);

        for (var ls = 0; ls < leafSegs; ls++) {
          var lu0 = ls / leafSegs;
          var lu1 = (ls + 1) / leafSegs;

          var archR0 = lu0 * lLen * 0.92;
          var archY0 = Math.sin(lu0 * Math.PI * 0.72) * 0.16 * lfProgress - lu0 * lu0 * 0.22;
          var lw0 = spec.w * Math.sin(Math.PI * Math.pow(Math.max(0.02, lu0), 0.72));
          if (ls === 0) lw0 = attachRad * 0.72;

          var archR1 = lu1 * lLen * 0.92;
          var archY1 = Math.sin(lu1 * Math.PI * 0.72) * 0.16 * lfProgress - lu1 * lu1 * 0.22;
          var lw1 = spec.w * Math.sin(Math.PI * Math.pow(lu1, 0.72));

          projectModelPoint(baseLX + archR0 * cosAz + lw0 * sinAz, baseLY + archY0, baseLZ + archR0 * sinAz - lw0 * cosAz, tmpProjA);
          projectModelPoint(baseLX + archR0 * cosAz - lw0 * sinAz, baseLY + archY0, baseLZ + archR0 * sinAz + lw0 * cosAz, tmpProjB);
          projectModelPoint(baseLX + archR1 * cosAz - lw1 * sinAz, baseLY + archY1, baseLZ + archR1 * sinAz + lw1 * cosAz, tmpProjC);
          projectModelPoint(baseLX + archR1 * cosAz + lw1 * sinAz, baseLY + archY1, baseLZ + archR1 * sinAz - lw1 * cosAz, tmpProjD);

          var e1x = tmpProjB.wx - tmpProjA.wx, e1y = tmpProjB.wy - tmpProjA.wy, e1z = tmpProjB.wz - tmpProjA.wz;
          var e2x = tmpProjD.wx - tmpProjA.wx, e2y = tmpProjD.wy - tmpProjA.wy, e2z = tmpProjD.wz - tmpProjA.wz;
          var lnx = e1y * e2z - e1z * e2y;
          var lny = e1z * e2x - e1x * e2z;
          var lnz = e1x * e2y - e1y * e2x;
          var lnLen = Math.sqrt(lnx * lnx + lny * lny + lnz * lnz) || 1;
          lnx /= lnLen; lny /= lnLen; lnz /= lnLen;

          var lMidX = (tmpProjA.wx + tmpProjB.wx + tmpProjC.wx + tmpProjD.wx) * 0.25;
          var lMidY = (tmpProjA.wy + tmpProjB.wy + tmpProjC.wy + tmpProjD.wy) * 0.25;
          var lMidZ = (tmpProjA.wz + tmpProjB.wz + tmpProjC.wz + tmpProjD.wz) * 0.25;

          if (lnx * lMidX + lny * lMidY + lnz * lMidZ > 0) {
            lnx = -lnx; lny = -lny; lnz = -lnz;
          }

          var lNdl = lnx * KEY_LX + lny * KEY_LY + lnz * KEY_LZ;
          if (lNdl < 0) lNdl = 0;
          var lRim = lnx * RIM_LX + lny * RIM_LY + lnz * RIM_LZ;
          lRim = lRim > 0 ? lRim * lRim * 0.18 : 0;

          var lLit = 0.36 + 0.56 * lNdl + lRim;
          var lr = clamp(Math.round(25 * lLit), 0, 255);
          var lg = clamp(Math.round(lerp(74, 112, lu0) * lLit), 0, 255);
          var lb = clamp(Math.round(37 * lLit), 0, 255);
          var leafCol = 'rgb(' + lr + ',' + lg + ',' + lb + ')';

          var lPrim = allocPrim();
          if (lPrim) {
            lPrim.type = 1;
            lPrim.z = lMidZ;
            lPrim.x0 = tmpProjA.sx; lPrim.y0 = tmpProjA.sy;
            lPrim.x1 = tmpProjB.sx; lPrim.y1 = tmpProjB.sy;
            lPrim.x2 = tmpProjC.sx; lPrim.y2 = tmpProjC.sy;
            lPrim.x3 = tmpProjD.sx; lPrim.y3 = tmpProjD.sy;
            lPrim.color = leafCol;
            lPrim.stroke = leafCol;
          }
        }
      }
    }

    // Coordenada Y común del interior del receptáculo donde nacen pétalos, estambres y pistilo
    var floralOriginY = anchorY + recepHeight * 0.74;

    // 4. SEIS PÉTALOS CON VOLUMEN, NERVADURA, BORDE DELICADO Y MOTAS
    if (budGrow > 0.01) {
      var nu = state.petalNU;
      var nv = state.petalNV;
      var stride = nv + 1;

      var outerBaseR = recepTopRadius * 0.86;
      var innerBaseR = recepTopRadius * 0.72;

      buildPetalSpineArrays(nu, true, outerOpen, budGrow, outerBaseR, floralOriginY, outerSpineR, outerSpineY, outerSpineT);
      buildPetalSpineArrays(nu, false, innerOpen, budGrow, innerBaseR, floralOriginY + 0.006 * budGrow, innerSpineR, innerSpineY, innerSpineT);

      for (var pIdx = 0; pIdx < 6; pIdx++) {
        var isOuterTepal = (pIdx % 2 === 0);
        var az = pIdx * (Math.PI / 3);
        var cosA = Math.cos(az);
        var sinA = Math.sin(az);
        var openFactor = isOuterTepal ? outerOpen : innerOpen;
        var spR = isOuterTepal ? outerSpineR : innerSpineR;
        var spY = isOuterTepal ? outerSpineY : innerSpineY;
        var spT = isOuterTepal ? outerSpineT : innerSpineT;

        // Evaluar y proyectar todos los vértices del pétalo en buffers tipados
        for (var iu = 0; iu <= nu; iu++) {
          var uVal = iu / nu;
          var rSpine = spR[iu];
          var ySpine = spY[iu];
          var tSpine = spT[iu];
          var rowBase = iu * stride;

          for (var iv = 0; iv <= nv; iv++) {
            var vVal = -1 + (2 * iv) / nv;
            evalPetalVertex(anchorX, anchorZ, rSpine, ySpine, tSpine, uVal, vVal, isOuterTepal, cosA, sinA, openFactor, budGrow, tmpPt);
            projectModelPoint(tmpPt.x, tmpPt.y, tmpPt.z, tmpProjA);

            var gIdx = rowBase + iv;
            gridWX[gIdx] = tmpProjA.wx;
            gridWY[gIdx] = tmpProjA.wy;
            gridWZ[gIdx] = tmpProjA.wz;
            gridSX[gIdx] = tmpProjA.sx;
            gridSY[gIdx] = tmpProjA.sy;
            gridP[gIdx] = tmpProjA.persp;
          }
        }

        var midCol = nv >> 1;
        var pxScale = camCache.scale / 220;

        for (var iu2 = 0; iu2 < nu; iu2++) {
          var uMid = (iu2 + 0.5) / nu;
          var row0 = iu2 * stride;
          var row1 = (iu2 + 1) * stride;

          for (var iv2 = 0; iv2 < nv; iv2++) {
            var vMid = Math.abs(-1 + (2 * (iv2 + 0.5)) / nv);
            var i00 = row0 + iv2;
            var i10 = row1 + iv2;
            var i11 = row1 + iv2 + 1;
            var i01 = row0 + iv2 + 1;

            var w00x = gridWX[i00], w00y = gridWY[i00], w00z = gridWZ[i00];
            var dvx = gridWX[i01] - w00x, dvy = gridWY[i01] - w00y, dvz = gridWZ[i01] - w00z;
            var dux = gridWX[i10] - w00x, duy = gridWY[i10] - w00y, duz = gridWZ[i10] - w00z;

            // Normal de la cara interna: cross(dP/dv, dP/du)
            var nx = dvy * duz - dvz * duy;
            var ny = dvz * dux - dvx * duz;
            var nz = dvx * duy - dvy * dux;
            var nLen = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
            nx /= nLen; ny /= nLen; nz /= nLen;

            var qMidX = (w00x + gridWX[i10] + gridWX[i11] + gridWX[i01]) * 0.25;
            var qMidY = (w00y + gridWY[i10] + gridWY[i11] + gridWY[i01]) * 0.25;
            var qMidZ = (w00z + gridWZ[i10] + gridWZ[i11] + gridWZ[i01]) * 0.25;

            // Orientación exacta en perspectiva respecto al ojo de la cámara (0,0,0)
            var isOuterFace = (nx * qMidX + ny * qMidY + nz * qMidZ) > 0;
            var lnx2 = isOuterFace ? -nx : nx;
            var lny2 = isOuterFace ? -ny : ny;
            var lnz2 = isOuterFace ? -nz : nz;

            var quadColor = shadePetalQuad(uMid, vMid, lnx2, lny2, lnz2, isOuterFace, isOuterTepal);

            var qPrim = allocPrim();
            if (qPrim) {
              qPrim.type = 1;
              qPrim.z = qMidZ;
              qPrim.x0 = gridSX[i00]; qPrim.y0 = gridSY[i00];
              qPrim.x1 = gridSX[i10]; qPrim.y1 = gridSY[i10];
              qPrim.x2 = gridSX[i11]; qPrim.y2 = gridSY[i11];
              qPrim.x3 = gridSX[i01]; qPrim.y3 = gridSY[i01];
              qPrim.color = quadColor;
              qPrim.stroke = quadColor;
            }
          }

          // Nervadura central iluminada según orientación 3D
          if (iu2 < nu - 1) {
            var m0 = row0 + midCol;
            var m1 = row1 + midCol;
            var mSide = row0 + Math.min(nv, midCol + 1);

            var mvx = gridWX[mSide] - gridWX[m0], mvy = gridWY[mSide] - gridWY[m0], mvz = gridWZ[mSide] - gridWZ[m0];
            var mux = gridWX[m1] - gridWX[m0], muy = gridWY[m1] - gridWY[m0], muz = gridWZ[m1] - gridWZ[m0];
            var mnx = mvy * muz - mvz * muy;
            var mny = mvz * mux - mvx * muz;
            var mnz = mvx * muy - mvy * mux;
            var mMidZ = (gridWZ[m0] + gridWZ[m1]) * 0.5;
            var innerFacing = (mnx * gridWX[m0] + mny * gridWY[m0] + mnz * gridWZ[m0]) <= 0;
            var midAlpha = (innerFacing ? 0.54 : 0.24) * smoothstep(0.04, 0.22, uMid) * (1 - smoothstep(0.82, 0.98, uMid));

            if (midAlpha > 0.03) {
              var mPrim = allocPrim();
              if (mPrim) {
                mPrim.type = 2;
                mPrim.z = mMidZ - 0.007;
                mPrim.x0 = gridSX[m0]; mPrim.y0 = gridSY[m0];
                mPrim.x1 = gridSX[m1]; mPrim.y1 = gridSY[m1];
                mPrim.width = Math.max(1.0, lerp(3.3, 1.0, uMid) * gridP[m0] * pxScale);
                mPrim.color = 'rgba(255, 234, 245, ' + midAlpha.toFixed(2) + ')';
                mPrim.stroke = '';
              }
            }
          }

          // Borde delicado perlado en ambos márgenes del pétalo
          if (uMid > 0.06 && openFactor > 0.12) {
            var edgeAlpha = 0.34 * smoothstep(0.12, 0.65, openFactor) * smoothstep(0.06, 0.22, uMid);
            if (edgeAlpha > 0.03) {
              var edgeCol = 'rgba(255, 238, 247, ' + edgeAlpha.toFixed(2) + ')';
              var eL0 = row0;
              var eL1 = row1;
              var ePrimL = allocPrim();
              if (ePrimL) {
                ePrimL.type = 2;
                ePrimL.z = (gridWZ[eL0] + gridWZ[eL1]) * 0.5 - 0.004;
                ePrimL.x0 = gridSX[eL0]; ePrimL.y0 = gridSY[eL0];
                ePrimL.x1 = gridSX[eL1]; ePrimL.y1 = gridSY[eL1];
                ePrimL.width = Math.max(0.75, 1.25 * gridP[eL0] * pxScale);
                ePrimL.color = edgeCol;
                ePrimL.stroke = '';
              }

              var eR0 = row0 + nv;
              var eR1 = row1 + nv;
              var ePrimR = allocPrim();
              if (ePrimR) {
                ePrimR.type = 2;
                ePrimR.z = (gridWZ[eR0] + gridWZ[eR1]) * 0.5 - 0.004;
                ePrimR.x0 = gridSX[eR0]; ePrimR.y0 = gridSY[eR0];
                ePrimR.x1 = gridSX[eR1]; ePrimR.y1 = gridSY[eR1];
                ePrimR.width = Math.max(0.75, 1.25 * gridP[eR0] * pxScale);
                ePrimR.color = edgeCol;
                ePrimR.stroke = '';
              }
            }
          }
        }

        // Pequeñas motas en la cara interna (visibles únicamente cuando la cara interna mira a cámara)
        if (openFactor > 0.26) {
          var freckles = petalFreckles[pIdx];
          var freckleFade = smoothstep(0.26, 0.72, openFactor);
          var fDarkCol = 'rgba(128, 20, 64, ' + (0.74 * freckleFade).toFixed(2) + ')';
          var fSoftCol = 'rgba(159, 24, 78, ' + (0.62 * freckleFade).toFixed(2) + ')';

          for (var fk = 0; fk < freckles.length; fk++) {
            var f = freckles[fk];
            sampleSpineArrays(nu, spR, spY, spT, f.u, tmpSpineSample);
            var fR = tmpSpineSample.r, fY = tmpSpineSample.y, fT = tmpSpineSample.theta;

            evalPetalVertex(anchorX, anchorZ, fR, fY, fT, f.u, f.v, isOuterTepal, cosA, sinA, openFactor, budGrow, tmpPt);
            projectModelPoint(tmpPt.x, tmpPt.y, tmpPt.z, tmpProjA);

            var uNext = Math.min(1, f.u + 0.03);
            sampleSpineArrays(nu, spR, spY, spT, uNext, tmpSpineSample);
            evalPetalVertex(anchorX, anchorZ, tmpSpineSample.r, tmpSpineSample.y, tmpSpineSample.theta, uNext, f.v, isOuterTepal, cosA, sinA, openFactor, budGrow, tmpPt);
            projectModelPoint(tmpPt.x, tmpPt.y, tmpPt.z, tmpProjB);

            evalPetalVertex(anchorX, anchorZ, fR, fY, fT, f.u, clamp(f.v + 0.06, -1, 1), isOuterTepal, cosA, sinA, openFactor, budGrow, tmpPt);
            projectModelPoint(tmpPt.x, tmpPt.y, tmpPt.z, tmpProjC);

            var fvx = tmpProjC.wx - tmpProjA.wx, fvy = tmpProjC.wy - tmpProjA.wy, fvz = tmpProjC.wz - tmpProjA.wz;
            var fux = tmpProjB.wx - tmpProjA.wx, fuy = tmpProjB.wy - tmpProjA.wy, fuz = tmpProjB.wz - tmpProjA.wz;
            var fnx = fvy * fuz - fvz * fuy;
            var fny = fvz * fux - fvx * fuz;
            var fnz = fvx * fuy - fvy * fux;

            if (fnx * tmpProjA.wx + fny * tmpProjA.wy + fnz * tmpProjA.wz < -0.015) {
              var fPrim = allocPrim();
              if (fPrim) {
                fPrim.type = 3;
                fPrim.z = tmpProjA.wz - 0.010;
                fPrim.x0 = tmpProjA.sx;
                fPrim.y0 = tmpProjA.sy;
                fPrim.r = Math.max(0.85, f.size * tmpProjA.persp * (camCache.scale / 230));
                fPrim.color = f.dark ? fDarkCol : fSoftCol;
              }
            }
          }
        }
      }
    }

    // 5. SEIS ESTAMBRES FINOS CON ANTERAS Y PISTILO BIEN DEFINIDO (mismo anclaje floral)
    if (stamenGrow > 0.015) {
      var stScale = camCache.scale / 220;
      var stLen = 0.58 * easeOutCubic(stamenGrow);
      var stSpread = lerp(0.045, 0.255, stamenGrow);
      var stSegs = 7;

      for (var st = 0; st < 6; st++) {
        var stAz = st * (Math.PI / 3) + Math.PI / 6;
        var stCos = Math.cos(stAz);
        var stSin = Math.sin(stAz);

        var prevSX = 0, prevSY = 0, prevWZ = 0;
        var tipWX = 0, tipWY = 0, tipWZ = 0, tipPersp = 1, tipZ = 0;

        for (var j = 0; j <= stSegs; j++) {
          var js = j / stSegs;
          // Filamento esbelto con arco natural hacia afuera y punta ligeramente erguida
          var srVal = 0.012 + stSpread * Math.pow(js, 1.15);
          var syVal = floralOriginY + 0.015 + stLen * js - Math.pow(js, 2.8) * 0.045;
          var wxSt = anchorX + srVal * stCos;
          var wzSt = anchorZ + srVal * stSin;

          projectModelPoint(wxSt, syVal, wzSt, tmpProjA);

          if (j > 0) {
            var stPrim = allocPrim();
            if (stPrim) {
              stPrim.type = 2;
              stPrim.z = (prevWZ + tmpProjA.wz) * 0.5;
              stPrim.x0 = prevSX; stPrim.y0 = prevSY;
              stPrim.x1 = tmpProjA.sx; stPrim.y1 = tmpProjA.sy;
              stPrim.width = Math.max(0.95, lerp(1.9, 1.05, js) * tmpProjA.persp * stScale);
              stPrim.color = 'rgb(' + Math.round(lerp(208, 254, js)) + ',' + Math.round(lerp(232, 224, js)) + ',' + Math.round(lerp(184, 236, js)) + ')';
              stPrim.stroke = '';
            }
          }

          prevSX = tmpProjA.sx;
          prevSY = tmpProjA.sy;
          prevWZ = tmpProjA.wz;
          tipWX = wxSt;
          tipWY = syVal;
          tipWZ = wzSt;
          tipPersp = tmpProjA.persp;
          tipZ = tmpProjA.wz;
        }

        // Antera oscilante fina con polen dorado
        if (stamenGrow > 0.18) {
          var antherAlpha = smoothstep(0.18, 0.62, stamenGrow);
          var tanX = -stSin * 0.058 + stCos * 0.012;
          var tanY = 0.020;
          var tanZ = stCos * 0.058 + stSin * 0.012;

          projectModelPoint(tipWX - tanX, tipWY - tanY, tipWZ - tanZ, tmpProjA);
          projectModelPoint(tipWX + tanX, tipWY + tanY, tipWZ + tanZ, tmpProjB);

          var aPrim = allocPrim();
          if (aPrim) {
            aPrim.type = 4;
            aPrim.z = tipZ - 0.012;
            aPrim.x0 = tmpProjA.sx; aPrim.y0 = tmpProjA.sy;
            aPrim.x1 = tmpProjB.sx; aPrim.y1 = tmpProjB.sy;
            aPrim.width = Math.max(2.6, 5.2 * tipPersp * stScale);
            aPrim.alpha = antherAlpha;
          }
        }
      }

      // Pistilo central subdividido (ovario basal + estilo esbelto + estigma trilobulado)
      var pisLen = 0.69 * easeOutCubic(stamenGrow);
      var pisSegs = 8;
      var prevPX = 0, prevPY = 0, prevPZ = 0;
      var styleTipX = anchorX, styleTipY = floralOriginY, styleTipZ = anchorZ;

      for (var pj = 0; pj <= pisSegs; pj++) {
        var pt = pj / pisSegs;
        // Ligera curvatura elegante propia del estilo del lirio
        var pxW = anchorX + Math.sin(pt * Math.PI * 0.65) * 0.016 * stamenGrow;
        var pyW = floralOriginY + 0.01 + pisLen * pt;
        var pzW = anchorZ + (1 - Math.cos(pt * Math.PI * 0.65)) * 0.014 * stamenGrow;

        projectModelPoint(pxW, pyW, pzW, tmpProjA);

        if (pj > 0) {
          var isOvary = pj <= 2;
          var pWidth = isOvary
            ? lerp(4.2, 3.0, pj / 2)
            : lerp(2.7, 2.1, (pj - 2) / (pisSegs - 2));
          var pPrim = allocPrim();
          if (pPrim) {
            pPrim.type = 2;
            pPrim.z = (prevPZ + tmpProjA.wz) * 0.5;
            pPrim.x0 = prevPX; pPrim.y0 = prevPY;
            pPrim.x1 = tmpProjA.sx; pPrim.y1 = tmpProjA.sy;
            pPrim.width = Math.max(1.4, pWidth * tmpProjA.persp * stScale);
            pPrim.color = isOvary
              ? 'rgb(132, 184, 118)'
              : 'rgb(' + Math.round(lerp(186, 236, pt)) + ',' + Math.round(lerp(222, 232, pt)) + ',' + Math.round(lerp(166, 218, pt)) + ')';
            pPrim.stroke = 'rgba(255, 250, 245, 0.22)';
          }
        }

        prevPX = tmpProjA.sx;
        prevPY = tmpProjA.sy;
        prevPZ = tmpProjA.wz;
        styleTipX = pxW;
        styleTipY = pyW;
        styleTipZ = pzW;
      }

      // Estigma trilobulado bien definido en la cima del pistilo
      if (stamenGrow > 0.25) {
        for (var lb = 0; lb < 3; lb++) {
          var lbAz = lb * ((Math.PI * 2) / 3) + 0.25;
          projectModelPoint(
            styleTipX + Math.cos(lbAz) * 0.026,
            styleTipY + 0.013,
            styleTipZ + Math.sin(lbAz) * 0.026,
            tmpProjA
          );
          var sgPrim = allocPrim();
          if (sgPrim) {
            sgPrim.type = 3;
            sgPrim.z = tmpProjA.wz - 0.008;
            sgPrim.x0 = tmpProjA.sx;
            sgPrim.y0 = tmpProjA.sy;
            sgPrim.r = Math.max(1.9, 3.4 * tmpProjA.persp * stScale);
            sgPrim.color = 'rgba(232, 186, 212, 0.96)';
          }
        }

        projectModelPoint(styleTipX, styleTipY + 0.018, styleTipZ, tmpProjA);
        var crownPrim = allocPrim();
        if (crownPrim) {
          crownPrim.type = 3;
          crownPrim.z = tmpProjA.wz - 0.011;
          crownPrim.x0 = tmpProjA.sx;
          crownPrim.y0 = tmpProjA.sy;
          crownPrim.r = Math.max(1.5, 2.5 * tmpProjA.persp * stScale);
          crownPrim.color = 'rgba(252, 228, 240, 0.98)';
        }
      }
    }

    // Ordenamiento por profundidad real de todas las piezas del modelo
    activeDrawList.length = drawCount;
    activeDrawList.sort(comparePrimsBackToFront);

    lCtx.lineCap = 'round';
    lCtx.lineJoin = 'round';

    for (var di = 0; di < drawCount; di++) {
      var item = activeDrawList[di];
      if (item.type === 1) {
        lCtx.beginPath();
        lCtx.moveTo(item.x0, item.y0);
        lCtx.lineTo(item.x1, item.y1);
        lCtx.lineTo(item.x2, item.y2);
        lCtx.lineTo(item.x3, item.y3);
        lCtx.closePath();
        lCtx.fillStyle = item.color;
        lCtx.fill();
        if (item.stroke) {
          lCtx.strokeStyle = item.stroke;
          lCtx.lineWidth = 0.6;
          lCtx.stroke();
        }
      } else if (item.type === 2) {
        lCtx.beginPath();
        lCtx.moveTo(item.x0, item.y0);
        lCtx.lineTo(item.x1, item.y1);
        lCtx.strokeStyle = item.color;
        lCtx.lineWidth = item.width;
        lCtx.stroke();

        if (item.stroke) {
          lCtx.beginPath();
          lCtx.moveTo(item.x0, item.y0);
          lCtx.lineTo(item.x1, item.y1);
          lCtx.strokeStyle = item.stroke;
          lCtx.lineWidth = Math.max(0.7, item.width * 0.35);
          lCtx.stroke();
        }
      } else if (item.type === 3) {
        lCtx.beginPath();
        lCtx.arc(item.x0, item.y0, item.r, 0, Math.PI * 2);
        lCtx.fillStyle = item.color;
        lCtx.fill();
      } else if (item.type === 4) {
        lCtx.globalAlpha = item.alpha;
        lCtx.beginPath();
        lCtx.moveTo(item.x0, item.y0);
        lCtx.lineTo(item.x1, item.y1);
        lCtx.strokeStyle = 'rgb(166, 72, 16)';
        lCtx.lineWidth = item.width;
        lCtx.stroke();

        lCtx.beginPath();
        lCtx.moveTo(item.x0, item.y0 - item.width * 0.14);
        lCtx.lineTo(item.x1, item.y1 - item.width * 0.14);
        lCtx.strokeStyle = 'rgba(251, 196, 46, 0.88)';
        lCtx.lineWidth = Math.max(1.1, item.width * 0.44);
        lCtx.stroke();
        lCtx.globalAlpha = 1;
      }
    }
  }

  /* =========================================================================
   * Animación y sincronización de la letra guiada 100% por audio.currentTime
   * (Funciona igual en todos los versos, incluidas las repeticiones seguidas)
   * ========================================================================= */
  function getLyricsArray() {
    return Array.isArray(window.LETRA_CANCION) ? window.LETRA_CANCION : [];
  }

  function findActiveLyricIndex(lyrics, t) {
    var active = -1;
    for (var i = 0; i < lyrics.length; i++) {
      if (typeof lyrics[i].tiempo === 'number' && lyrics[i].tiempo <= t) {
        active = i;
      } else {
        break;
      }
    }
    return active;
  }

  function hideLyricElement() {
    if (!state.lyricHidden) {
      lyricTextEl.style.opacity = '0';
      lyricTextEl.textContent = '';
      state.lyricHidden = true;
      state.lyricSteadyCached = false;
    }
  }

  function updateLyricsFromAudio(t) {
    if (!state.started) {
      hideLyricElement();
      return;
    }

    var lyrics = getLyricsArray();
    var idx = findActiveLyricIndex(lyrics, t);

    if (idx < 0 || !lyrics[idx]) {
      state.activeLyricIndex = -1;
      hideLyricElement();
      return;
    }

    var entry = lyrics[idx];
    var text = typeof entry.texto === 'string' ? entry.texto : '';
    if (!text) {
      state.activeLyricIndex = idx;
      hideLyricElement();
      return;
    }

    // Actualizar el texto al cambiar de índice (incluso si el texto repetido es idéntico)
    if (idx !== state.activeLyricIndex) {
      state.activeLyricIndex = idx;
      lyricTextEl.textContent = text;
      state.lyricSteadyCached = false;
    }

    var tStart = entry.tiempo;
    var tEnd;
    if (idx + 1 < lyrics.length && typeof lyrics[idx + 1].tiempo === 'number') {
      tEnd = lyrics[idx + 1].tiempo;
    } else {
      var fallbackEnd = tStart + 10.0;
      if (isFinite(audio.duration) && audio.duration > tStart + 2) {
        tEnd = Math.min(tStart + 12.0, audio.duration);
      } else {
        tEnd = fallbackEnd;
      }
    }

    var duration = Math.max(0.4, tEnd - tStart);
    var localT = t - tStart;

    if (localT < 0 || localT >= duration) {
      if (!state.lyricHidden) {
        lyricTextEl.style.opacity = '0';
        state.lyricHidden = true;
        state.lyricSteadyCached = false;
      }
      return;
    }

    // Duraciones de entrada y salida proporcionales: se acortan en versos breves para leerse bien
    var inDur = clamp(duration * 0.22, 0.20, 0.68);
    var outDur = clamp(duration * 0.26, 0.24, 0.80);

    var opacity = 1;
    var textAlpha = 0.25;
    var whiteGlowAlpha = 0.14;
    var whiteGlowRadius = 24;
    var pinkGlowAlpha = 0.10;
    var yOffset = 0;

    if (localT < inDur) {
      // ENTRADA: aparece desde transparente iluminándose con un resplandor blanco suave
      var pIn = smoothstep(0, inDur, localT);
      var inBloom = Math.sin(pIn * Math.PI);
      opacity = pIn;
      textAlpha = 0.25 + 0.18 * inBloom;
      whiteGlowAlpha = 0.14 + 0.38 * inBloom;
      whiteGlowRadius = 22 + 18 * inBloom;
      pinkGlowAlpha = 0.10 + 0.12 * inBloom;
      yOffset = (1 - pIn) * (state.reducedMotion ? 0 : 6);
      state.lyricSteadyCached = false;
    } else if (localT <= duration - outDur) {
      // MIENTRAS SE CANTA: queda visible, blanco y tenue (sin mutar el DOM si ya está fijo)
      if (state.lyricSteadyCached && !state.lyricHidden) {
        return;
      }
      opacity = 1;
      textAlpha = 0.25;
      whiteGlowAlpha = 0.14;
      whiteGlowRadius = 24;
      pinkGlowAlpha = 0.10;
      yOffset = 0;
      state.lyricSteadyCached = true;
    } else {
      // SALIDA: el brillo blanco se intensifica ligeramente y luego se desvanece por completo
      var uOut = (localT - (duration - outDur)) / outDur;
      var flare = smoothstep(0.0, 0.35, uOut) * (1 - smoothstep(0.35, 0.96, uOut));
      var fade = 1 - smoothstep(0.28, 0.985, uOut);
      opacity = fade;
      textAlpha = 0.25 + 0.24 * flare;
      whiteGlowAlpha = 0.14 + 0.50 * flare;
      whiteGlowRadius = 24 + 22 * flare;
      pinkGlowAlpha = 0.10 + 0.18 * flare;
      yOffset = -smoothstep(0.25, 1.0, uOut) * (state.reducedMotion ? 0 : 4);
      state.lyricSteadyCached = false;
    }

    if (opacity <= 0.002) {
      lyricTextEl.style.opacity = '0';
      state.lyricHidden = true;
      return;
    }

    state.lyricHidden = false;
    lyricTextEl.style.opacity = opacity.toFixed(3);
    lyricTextEl.style.color = 'rgba(255, 255, 255, ' + textAlpha.toFixed(3) + ')';
    lyricTextEl.style.textShadow =
      '0 0 ' + Math.round(whiteGlowRadius) + 'px rgba(255, 255, 255, ' + whiteGlowAlpha.toFixed(3) + '), ' +
      '0 0 50px rgba(244, 114, 182, ' + pinkGlowAlpha.toFixed(3) + ')';
    if (!state.reducedMotion) {
      lyricTextEl.style.transform = 'translate3d(0, ' + yOffset.toFixed(2) + 'px, 0)';
    }
  }

  /* =========================================================================
   * Modo para marcar tiempos
   * ========================================================================= */
  var markerState = {
    sourceVerses: [],
    marks: []
  };

  function buildSourceVerses() {
    var raw = getLyricsArray();
    var verses = [];
    for (var i = 0; i < raw.length; i++) {
      if (raw[i] && typeof raw[i].texto === 'string' && raw[i].texto.trim() !== '') {
        verses.push(raw[i].texto.trim());
      }
    }
    markerState.sourceVerses = verses;
  }

  function updateMarkerUI() {
    var total = markerState.sourceVerses.length;
    var count = markerState.marks.length;

    if (count < total) {
      markerNextVerseEl.textContent = markerState.sourceVerses[count];
    } else {
      markerNextVerseEl.textContent = 'Verso adicional #' + (count + 1);
    }

    markerProgressEl.textContent = count + ' / ' + total + ' versos';
    if (count > 0) {
      var last = markerState.marks[count - 1];
      markerLastTimeEl.textContent = 'Último: ' + last.tiempo.toFixed(2) + 's';
    } else {
      markerLastTimeEl.textContent = 'Último: —';
    }
  }

  function recordMarkerTap() {
    if (!state.markerMode || !state.started) return;
    var t = Number((audio.currentTime || 0).toFixed(2));
    var idx = markerState.marks.length;
    var text = idx < markerState.sourceVerses.length
      ? markerState.sourceVerses[idx]
      : 'Verso ' + (idx + 1);

    markerState.marks.push({ tiempo: t, texto: text });
    updateMarkerUI();

    if (!markerOutputEl.classList.contains('is-hidden')) {
      markerOutputEl.value = formatExportedLyrics();
    }
  }

  function undoMarkerTap() {
    if (markerState.marks.length > 0) {
      markerState.marks.pop();
      updateMarkerUI();
      if (!markerOutputEl.classList.contains('is-hidden')) {
        markerOutputEl.value = formatExportedLyrics();
      }
    }
  }

  function resetMarkerTaps() {
    markerState.marks = [];
    markerOutputEl.value = '';
    markerOutputEl.classList.add('is-hidden');
    updateMarkerUI();
  }

  function formatExportedLyrics() {
    var lines = ['window.LETRA_CANCION = ['];
    for (var i = 0; i < markerState.marks.length; i++) {
      var m = markerState.marks[i];
      var escaped = m.texto.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      var comma = i < markerState.marks.length - 1 ? ',' : '';
      lines.push('  { tiempo: ' + m.tiempo.toFixed(2) + ', texto: "' + escaped + '" }' + comma);
    }
    lines.push('];');
    return lines.join('\n');
  }

  function copyMarkerTimes() {
    var code = formatExportedLyrics();
    markerOutputEl.value = code;
    markerOutputEl.classList.remove('is-hidden');

    var originalLabel = markerCopyBtn.textContent;
    function showCopied() {
      markerCopyBtn.textContent = '¡Copiado!';
      setTimeout(function () {
        markerCopyBtn.textContent = originalLabel;
      }, 1800);
    }

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(code).then(showCopied, function () {
        markerOutputEl.select();
        try {
          document.execCommand('copy');
          showCopied();
        } catch (err) {
          markerCopyBtn.textContent = 'Listo abajo';
        }
      });
    } else {
      markerOutputEl.select();
      try {
        document.execCommand('copy');
        showCopied();
      } catch (err) {
        markerCopyBtn.textContent = 'Listo abajo';
      }
    }
  }

  function setMarkerMode(enabled) {
    state.markerMode = enabled;
    markerToggleBtn.setAttribute('aria-pressed', enabled ? 'true' : 'false');
    if (enabled) {
      buildSourceVerses();
      updateMarkerUI();
      markerPanel.classList.remove('is-hidden');
    } else {
      markerPanel.classList.add('is-hidden');
    }
  }

  /* =========================================================================
   * Controles de inicio, pausa, reinicio y audio
   * ========================================================================= */
  function updatePauseButtonUI() {
    var icon = pauseBtn.querySelector('.ctrl-icon');
    var label = pauseBtn.querySelector('.ctrl-text');
    if (state.paused) {
      icon.textContent = '▶';
      label.textContent = 'Reanudar';
      pauseBtn.setAttribute('aria-label', 'Reanudar');
    } else {
      icon.textContent = '❚❚';
      label.textContent = 'Pausa';
      pauseBtn.setAttribute('aria-label', 'Pausar');
    }
  }

  function safePlayAudio() {
    try {
      var playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(function () {
          audioFallbackLabel.classList.remove('is-hidden');
        });
      }
    } catch (err) {
      audioFallbackLabel.classList.remove('is-hidden');
    }
  }

  function resetAudioTimeSafe() {
    try {
      if (audio.readyState >= 1) {
        audio.currentTime = 0;
      }
    } catch (err) {
      // Ignorar si los metadatos aún no están listos en Safari/iOS
    }
  }

  function startExperience() {
    if (state.started) return;
    state.started = true;
    state.paused = false;
    state.activeLyricIndex = -2;
    state.lyricSteadyCached = false;
    state.rotationAngle = 0.35;
    state.ambientClock = 0;

    resetAudioTimeSafe();
    safePlayAudio();

    startOverlay.classList.add('is-hidden');
    controlsBar.classList.remove('is-hidden');
    updatePauseButtonUI();
    updateLyricsFromAudio(0);
  }

  function togglePause() {
    if (!state.started) return;
    if (state.paused) {
      state.paused = false;
      safePlayAudio();
    } else {
      state.paused = true;
      audio.pause();
    }
    updatePauseButtonUI();
  }

  function restartExperience() {
    if (!state.started) return;
    state.paused = false;
    state.activeLyricIndex = -2;
    state.lyricSteadyCached = false;
    state.rotationAngle = 0.35;
    state.ambientClock = 0;
    hideLyricElement();

    audio.pause();
    resetAudioTimeSafe();
    safePlayAudio();

    updatePauseButtonUI();
    updateLyricsFromAudio(0);
  }

  /* =========================================================================
   * Bucle principal de animación (buscando 60 FPS constantes)
   * ========================================================================= */
  function downgradeForPerformance() {
    if (state.tier === 'high') {
      applyTierSettings('medium');
      resizeCanvases();
    } else if (state.tier === 'medium') {
      applyTierSettings('low');
      resizeCanvases();
    } else if (state.maxDpr > 1.0) {
      state.maxDpr = 1.0;
      state.activeParticles = Math.min(state.activeParticles, 18);
      resizeCanvases();
    }
  }

  function loop(now) {
    if (!state.lastFrameTime) state.lastFrameTime = now;
    var rawDt = (now - state.lastFrameTime) / 1000;
    state.lastFrameTime = now;
    var dt = clamp(rawDt, 0.001, 0.05);

    // Monitoreo suave de rendimiento para mantener 60 FPS en celulares modestos
    if (state.started && !state.paused && rawDt < 0.25) {
      state.avgDt = state.avgDt * 0.9 + rawDt * 0.1;
      if (state.avgDt > 0.024) {
        state.slowFrames++;
        if (state.slowFrames > 28) {
          downgradeForPerformance();
          state.slowFrames = 0;
          state.avgDt = 0.0167;
        }
      } else {
        state.slowFrames = Math.max(0, state.slowFrames - 1);
      }
    }

    var currentAudioTime = audio.currentTime || 0;

    if (state.started && !state.paused) {
      state.ambientClock += dt;
      state.rotationAngle = (state.rotationAngle + dt * 0.19) % (Math.PI * 2);
    }

    var wholeSec = Math.floor(currentAudioTime);
    if (wholeSec !== state.lastDisplayedSec) {
      state.lastDisplayedSec = wholeSec;
      timeDisplay.textContent = formatTime(wholeSec);
    }

    updateLyricsFromAudio(currentAudioTime);
    updateAndDrawParticles(dt, currentAudioTime);
    renderLily3D(currentAudioTime);

    requestAnimationFrame(loop);
  }

  /* =========================================================================
   * Eventos (compatibles con Chrome, Safari iOS, Firefox y Edge)
   * ========================================================================= */
  startBtn.addEventListener('click', startExperience);

  pauseBtn.addEventListener('click', function () {
    pauseBtn.blur();
    togglePause();
  });

  restartBtn.addEventListener('click', function () {
    restartBtn.blur();
    restartExperience();
  });

  markerToggleBtn.addEventListener('click', function () {
    markerToggleBtn.blur();
    setMarkerMode(!state.markerMode);
  });

  markerCloseBtn.addEventListener('click', function () {
    setMarkerMode(false);
  });

  markerTapBtn.addEventListener('click', function (e) {
    e.stopPropagation();
    recordMarkerTap();
  });

  markerUndoBtn.addEventListener('click', function (e) {
    e.stopPropagation();
    undoMarkerTap();
  });

  markerResetBtn.addEventListener('click', function (e) {
    e.stopPropagation();
    resetMarkerTaps();
  });

  markerCopyBtn.addEventListener('click', function (e) {
    e.stopPropagation();
    copyMarkerTimes();
  });

  // Tocar la pantalla en modo marcar tiempos (compatible con PointerEvent y Touch en Safari)
  var tapEventName = window.PointerEvent ? 'pointerdown' : 'touchstart';
  stage.addEventListener(tapEventName, function (e) {
    if (!state.markerMode || !state.started) return;
    var target = e.target;
    if (target && target.closest && (
      target.closest('#controls-bar') ||
      target.closest('#marker-panel') ||
      target.closest('#start-overlay')
    )) {
      return;
    }
    recordMarkerTap();
  }, { passive: true });

  window.addEventListener('keydown', function (e) {
    if (e.code === 'Space' || e.key === ' ') {
      if (state.markerMode && state.started) {
        e.preventDefault();
        if (!e.repeat) {
          recordMarkerTap();
        }
      }
    }
  });

  var audioSources = audio.querySelectorAll('source');
  var lastAudioSource = audioSources.length ? audioSources[audioSources.length - 1] : audio;

  lastAudioSource.addEventListener('error', function () {
    state.audioFailed = true;
    audioFallbackLabel.classList.remove('is-hidden');
  });

  audio.addEventListener('canplay', function () {
    state.audioFailed = false;
    audioFallbackLabel.classList.add('is-hidden');
  });

  audio.addEventListener('ended', function () {
    state.paused = true;
    updatePauseButtonUI();
  });

  audio.addEventListener('seeked', function () {
    state.lyricSteadyCached = false;
    updateLyricsFromAudio(audio.currentTime || 0);
  });

  audioFileInput.addEventListener('change', function (e) {
    var file = e.target.files && e.target.files[0];
    if (!file) return;
    if (state.fallbackObjectUrl) {
      URL.revokeObjectURL(state.fallbackObjectUrl);
    }
    state.fallbackObjectUrl = URL.createObjectURL(file);
    audio.src = state.fallbackObjectUrl;
    audio.load();
    audioFallbackLabel.classList.add('is-hidden');
    if (state.started) {
      state.paused = false;
      state.activeLyricIndex = -2;
      state.lyricSteadyCached = false;
      resetAudioTimeSafe();
      safePlayAudio();
      updatePauseButtonUI();
    }
  });

  window.addEventListener('resize', resizeCanvases);
  window.addEventListener('orientationchange', function () {
    setTimeout(resizeCanvases, 120);
  });

  /* =========================================================================
   * Inicialización
   * ========================================================================= */
  detectDeviceTier();
  buildCachedSprites();
  resizeCanvases();
  initParticles();
  buildSourceVerses();
  requestAnimationFrame(loop);
})();
