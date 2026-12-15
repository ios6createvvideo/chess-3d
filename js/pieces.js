import * as THREE from '../lib/three.module.js';

// Visual themes for the 3D arena, board, and pieces
export const THEMES = {
  classic: {
    name: 'Классика',
    bg: 0x10141f,
    fogColor: 0x10141f,
    lightSquare: 0xe9dfd0,
    darkSquare: 0x6f4e37,
    boardFrame: 0x2c1e16,
    frameTrim: 0xc8a45c,
    whitePiece: { color: 0xf7f3e8, roughness: 0.25, metalness: 0.1, emissive: 0x000000, emissiveIntensity: 0 },
    blackPiece: { color: 0x232732, roughness: 0.28, metalness: 0.3, emissive: 0x000000, emissiveIntensity: 0 },
    ambient: 0xffffff,
    ambientIntensity: 0.72,
    keyLight: 0xfff5e4,
    keyIntensity: 1.55,
    rimLight: 0x7ba4ff,
    rimIntensity: 0.55,
    particleColor: 0xf0d28c,
    highlightMove: 0x45d483,
    highlightCapture: 0xff4d6d,
    highlightSelect: 0xffc857,
  },
  cyber: {
    name: 'Киберпанк',
    bg: 0x070714,
    fogColor: 0x070714,
    lightSquare: 0x1b2038,
    darkSquare: 0x0d1020,
    boardFrame: 0x0a0d1c,
    frameTrim: 0x00f0ff,
    whitePiece: { color: 0x9df9ff, roughness: 0.18, metalness: 0.45, emissive: 0x00b8d4, emissiveIntensity: 0.42 },
    blackPiece: { color: 0xff80d5, roughness: 0.18, metalness: 0.45, emissive: 0xd5008f, emissiveIntensity: 0.45 },
    ambient: 0x8090ff,
    ambientIntensity: 0.6,
    keyLight: 0x00f0ff,
    keyIntensity: 1.35,
    rimLight: 0xff2a9d,
    rimIntensity: 1.25,
    particleColor: 0x00f0ff,
    highlightMove: 0x00f5a0,
    highlightCapture: 0xff2a6d,
    highlightSelect: 0xffe600,
  },
  cosmic: {
    name: 'Космос',
    bg: 0x0b081a,
    fogColor: 0x0b081a,
    lightSquare: 0x352c5c,
    darkSquare: 0x181330,
    boardFrame: 0x140f29,
    frameTrim: 0xb37cff,
    whitePiece: { color: 0xdde7ff, roughness: 0.12, metalness: 0.55, emissive: 0x5c7cff, emissiveIntensity: 0.35 },
    blackPiece: { color: 0x7242b8, roughness: 0.15, metalness: 0.65, emissive: 0x461591, emissiveIntensity: 0.42 },
    ambient: 0x9e8cff,
    ambientIntensity: 0.65,
    keyLight: 0xd9c2ff,
    keyIntensity: 1.4,
    rimLight: 0x4de1ff,
    rimIntensity: 1.0,
    particleColor: 0xc299ff,
    highlightMove: 0x58e6ff,
    highlightCapture: 0xff5c93,
    highlightSelect: 0xffd166,
  },
  emerald: {
    name: 'Изумруд',
    bg: 0x081512,
    fogColor: 0x081512,
    lightSquare: 0xdce8e0,
    darkSquare: 0x1a5e4a,
    boardFrame: 0x0e2c23,
    frameTrim: 0xdcb862,
    whitePiece: { color: 0xf4e3b2, roughness: 0.22, metalness: 0.68, emissive: 0x3d2e08, emissiveIntensity: 0.08 },
    blackPiece: { color: 0x142c26, roughness: 0.24, metalness: 0.52, emissive: 0x05291f, emissiveIntensity: 0.22 },
    ambient: 0xd8fff0,
    ambientIntensity: 0.72,
    keyLight: 0xfff3d4,
    keyIntensity: 1.5,
    rimLight: 0x38d9a9,
    rimIntensity: 0.85,
    particleColor: 0x38d9a9,
    highlightMove: 0x40f0a0,
    highlightCapture: 0xff5e6c,
    highlightSelect: 0xffd166,
  },
};

// Helper: build lathe geometry from [radius, y] pairs
function makeLathe(points, segments = 28) {
  const vecs = points.map(([r, y]) => new THREE.Vector2(r, y));
  const geo = new THREE.LatheGeometry(vecs, segments);
  geo.computeVertexNormals();
  return geo;
}

const GEOMETRY_CACHE = {};

function getPieceGroupGeometries(type) {
  if (GEOMETRY_CACHE[type]) return GEOMETRY_CACHE[type];
  const parts = [];

  if (type === 'p') {
    // Pawn
    parts.push({
      geo: makeLathe([
        [0.0, 0.0], [0.34, 0.0], [0.34, 0.07], [0.29, 0.12],
        [0.24, 0.20], [0.16, 0.45], [0.13, 0.64], [0.21, 0.69],
        [0.14, 0.74], [0.0, 0.74]
      ]),
      pos: [0, 0, 0],
    });
    parts.push({ geo: new THREE.SphereGeometry(0.185, 22, 18), pos: [0, 0.89, 0] });
  } else if (type === 'r') {
    // Rook
    parts.push({
      geo: makeLathe([
        [0.0, 0.0], [0.38, 0.0], [0.38, 0.08], [0.32, 0.15],
        [0.25, 0.28], [0.22, 0.78], [0.29, 0.86], [0.30, 1.02],
        [0.21, 1.02], [0.21, 0.94], [0.0, 0.94]
      ]),
      pos: [0, 0, 0],
    });
    // 6 battlements around top
    const merlon = new THREE.BoxGeometry(0.11, 0.13, 0.1);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      parts.push({
        geo: merlon,
        pos: [Math.cos(a) * 0.255, 1.08, Math.sin(a) * 0.255],
        rotY: -a,
      });
    }
  } else if (type === 'n') {
    // Knight base + sculpted extruded horse head
    parts.push({
      geo: makeLathe([
        [0.0, 0.0], [0.38, 0.0], [0.38, 0.08], [0.32, 0.15],
        [0.27, 0.26], [0.23, 0.36], [0.0, 0.36]
      ]),
      pos: [0, 0, 0],
    });

    const shape = new THREE.Shape();
    shape.moveTo(-0.18, 0.32);
    shape.lineTo(0.20, 0.32);
    shape.quadraticCurveTo(0.24, 0.62, 0.16, 0.84);
    shape.lineTo(0.28, 0.74);
    shape.lineTo(0.32, 0.84);
    shape.lineTo(0.15, 1.04);
    shape.lineTo(0.06, 1.18);
    shape.lineTo(-0.02, 1.08);
    shape.quadraticCurveTo(-0.24, 1.02, -0.25, 0.72);
    shape.quadraticCurveTo(-0.24, 0.50, -0.18, 0.32);

    const extrudeGeo = new THREE.ExtrudeGeometry(shape, {
      depth: 0.22,
      bevelEnabled: true,
      bevelThickness: 0.04,
      bevelSize: 0.035,
      bevelSegments: 3,
    });
    extrudeGeo.translate(0, 0, -0.11);
    extrudeGeo.computeVertexNormals();
    parts.push({ geo: extrudeGeo, pos: [0, 0, 0], rotY: -Math.PI / 2 });
  } else if (type === 'b') {
    // Bishop
    parts.push({
      geo: makeLathe([
        [0.0, 0.0], [0.37, 0.0], [0.37, 0.08], [0.31, 0.14],
        [0.24, 0.24], [0.16, 0.68], [0.24, 0.76], [0.15, 0.82],
        [0.22, 0.96], [0.17, 1.12], [0.07, 1.24], [0.0, 1.26]
      ]),
      pos: [0, 0, 0],
    });
    parts.push({ geo: new THREE.SphereGeometry(0.065, 14, 12), pos: [0, 1.31, 0] });
  } else if (type === 'q') {
    // Queen
    parts.push({
      geo: makeLathe([
        [0.0, 0.0], [0.41, 0.0], [0.41, 0.09], [0.35, 0.16],
        [0.27, 0.28], [0.18, 0.86], [0.28, 0.95], [0.19, 1.02],
        [0.29, 1.22], [0.23, 1.26], [0.17, 1.18], [0.0, 1.18]
      ]),
      pos: [0, 0, 0],
    });
    // Crown pearls
    const pearl = new THREE.SphereGeometry(0.052, 12, 10);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      parts.push({
        geo: pearl,
        pos: [Math.cos(a) * 0.24, 1.29, Math.sin(a) * 0.24],
      });
    }
    parts.push({ geo: new THREE.SphereGeometry(0.09, 16, 12), pos: [0, 1.36, 0] });
  } else if (type === 'k') {
    // King
    parts.push({
      geo: makeLathe([
        [0.0, 0.0], [0.43, 0.0], [0.43, 0.09], [0.37, 0.17],
        [0.28, 0.30], [0.19, 0.94], [0.30, 1.04], [0.21, 1.12],
        [0.29, 1.32], [0.18, 1.38], [0.0, 1.38]
      ]),
      pos: [0, 0, 0],
    });
    // Cross on top
    parts.push({ geo: new THREE.BoxGeometry(0.08, 0.28, 0.08), pos: [0, 1.52, 0] });
    parts.push({ geo: new THREE.BoxGeometry(0.22, 0.075, 0.08), pos: [0, 1.56, 0] });
  }

  GEOMETRY_CACHE[type] = parts;
  return parts;
}

export function createPieceMaterial(color, themeKey = 'classic') {
  const theme = THEMES[themeKey] || THEMES.classic;
  const spec = color === 'w' ? theme.whitePiece : theme.blackPiece;
  return new THREE.MeshStandardMaterial({
    color: spec.color,
    roughness: spec.roughness,
    metalness: spec.metalness,
    emissive: spec.emissive,
    emissiveIntensity: spec.emissiveIntensity,
  });
}

export function createChessPieceMesh(type, color, material) {
  const group = new THREE.Group();
  const parts = getPieceGroupGeometries(type);

  for (const p of parts) {
    const mesh = new THREE.Mesh(p.geo, material);
    mesh.position.set(p.pos[0], p.pos[1], p.pos[2]);
    if (p.rotY) mesh.rotation.y = p.rotY;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  // Face knights towards the opponent
  if (type === 'n') {
    group.rotation.y = color === 'w' ? Math.PI : 0;
  }

  group.userData = { type, color };
  return group;
}
