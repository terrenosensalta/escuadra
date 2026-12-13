import type { CornerInfo, LengthUnit, PlanPoint, SegmentInfo, Square345Result } from '../types/plan';

export const DEG_TO_RAD = Math.PI / 180;
export const RAD_TO_DEG = 180 / Math.PI;

export function makeId(prefix = 'pt'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function distance(a: { x: number; y: number }, b: { x: number; y: number }): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return Math.hypot(dx, dy);
}

/** Ángulo en grados [0, 360) del vector a -> b */
export function segmentAngleDeg(a: { x: number; y: number }, b: { x: number; y: number }): number {
  const rad = Math.atan2(b.y - a.y, b.x - a.x);
  const deg = rad * RAD_TO_DEG;
  return (deg + 360) % 360;
}

/** Diferencia angular mínima en grados [-180, 180] */
export function normalizeAngleDelta(deltaDeg: number): number {
  let d = ((deltaDeg + 180) % 360 + 360) % 360 - 180;
  if (d === -180) d = 180;
  return d;
}

/** Ángulo entre dos segmentos que convergen en `curr`: (prev -> curr) y (curr -> next), en [0, 180] */
export function vertexAngleDeg(
  prev: { x: number; y: number },
  curr: { x: number; y: number },
  next: { x: number; y: number }
): number {
  const v1x = prev.x - curr.x;
  const v1y = prev.y - curr.y;
  const v2x = next.x - curr.x;
  const v2y = next.y - curr.y;
  const len1 = Math.hypot(v1x, v1y);
  const len2 = Math.hypot(v2x, v2y);
  if (len1 < 1e-6 || len2 < 1e-6) return 0;
  const cosTheta = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (len1 * len2)));
  return Math.acos(cosTheta) * RAD_TO_DEG;
}

/**
 * Alinea un nuevo punto a los ejes 0°, 90°, 180°, 270° (o 45° si allow45=true)
 * cuando está dentro de `toleranceDeg`, conservando la distancia original.
 */
export function snapPointToOrtho(
  origin: { x: number; y: number },
  target: { x: number; y: number },
  toleranceDeg = 10,
  allow45 = false
): { x: number; y: number; snapped: boolean; snappedAngleDeg: number } {
  const len = distance(origin, target);
  if (len < 1e-5) {
    return { x: target.x, y: target.y, snapped: false, snappedAngleDeg: 0 };
  }
  const rawAngle = segmentAngleDeg(origin, target);
  const step = allow45 ? 45 : 90;
  const nearest = Math.round(rawAngle / step) * step;
  const diff = Math.abs(normalizeAngleDelta(rawAngle - nearest));

  if (diff <= toleranceDeg) {
    const rad = nearest * DEG_TO_RAD;
    return {
      x: round3(origin.x + len * Math.cos(rad)),
      y: round3(origin.y + len * Math.sin(rad)),
      snapped: true,
      snappedAngleDeg: ((nearest % 360) + 360) % 360,
    };
  }
  return {
    x: round3(target.x),
    y: round3(target.y),
    snapped: false,
    snappedAngleDeg: rawAngle,
  };
}

/**
 * Alinea `target` a 0°, 90° o 180° respecto de la pared anterior (beforePrev -> prev),
 * conservando la distancia medida. A diferencia de snapPointToOrtho, no depende del norte.
 */
export function snapPointToPreviousSegment(
  beforePrev: { x: number; y: number },
  prev: { x: number; y: number },
  target: { x: number; y: number },
  toleranceDeg = 10
): { x: number; y: number; snapped: boolean } {
  const wallDir = segmentAngleDeg(beforePrev, prev);
  const turn = normalizeAngleDelta(segmentAngleDeg(prev, target) - wallDir);
  const nearest = Math.round(turn / 90) * 90;
  if (Math.abs(turn - nearest) > toleranceDeg) {
    return { x: round3(target.x), y: round3(target.y), snapped: false };
  }
  const len = distance(prev, target);
  const rad = (wallDir + nearest) * DEG_TO_RAD;
  return {
    x: round3(prev.x + len * Math.cos(rad)),
    y: round3(prev.y + len * Math.sin(rad)),
    snapped: true,
  };
}

/**
 * Alinea un plano completo a escuadra:
 * - Rota la primera pared al eje horizontal (0°) si está cerca, o mantiene su rumbo.
 * - Ajusta cada pared siguiente a múltiplos exactos de 90° cuando su ángulo respecto
 *   a la pared anterior está dentro de `toleranceDeg` de 90° o 180°, conservando la
 *   longitud medida de cada tramo.
 */
export function autoSquarePlan(points: PlanPoint[], toleranceDeg = 15): PlanPoint[] {
  if (points.length < 2) return points;

  const result: PlanPoint[] = [{ ...points[0], x: round3(points[0].x), y: round3(points[0].y) }];

  // Primer segmento: si está cerca de un eje cardinal (0/90/180/270), lo alineamos
  const firstLen = distance(points[0], points[1]);
  const firstRaw = segmentAngleDeg(points[0], points[1]);
  const firstSnap = Math.round(firstRaw / 90) * 90;
  const firstAngle =
    Math.abs(normalizeAngleDelta(firstRaw - firstSnap)) <= toleranceDeg ? firstSnap : firstRaw;

  result.push({
    ...points[1],
    x: round3(result[0].x + firstLen * Math.cos(firstAngle * DEG_TO_RAD)),
    y: round3(result[0].y + firstLen * Math.sin(firstAngle * DEG_TO_RAD)),
  });

  let prevDir = firstAngle;

  for (let i = 2; i < points.length; i++) {
    const segLen = distance(points[i - 1], points[i]);
    const rawDir = segmentAngleDeg(points[i - 1], points[i]);
    const turn = normalizeAngleDelta(rawDir - prevDir);

    // Buscamos el giro ortogonal más cercano (-90, 0, +90, 180)
    const candidates = [-90, 0, 90, 180];
    let chosenDir = rawDir;
    for (const c of candidates) {
      if (Math.abs(normalizeAngleDelta(turn - c)) <= toleranceDeg) {
        chosenDir = prevDir + c;
        break;
      }
    }

    const prevPt = result[i - 1];
    result.push({
      ...points[i],
      x: round3(prevPt.x + segLen * Math.cos(chosenDir * DEG_TO_RAD)),
      y: round3(prevPt.y + segLen * Math.sin(chosenDir * DEG_TO_RAD)),
    });
    prevDir = chosenDir;
  }

  return result;
}

export function getSegments(points: PlanPoint[], closed: boolean): SegmentInfo[] {
  if (points.length < 2) return [];
  const segs: SegmentInfo[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const from = points[i];
    const to = points[i + 1];
    segs.push({
      index: i,
      from,
      to,
      lengthM: distance(from, to),
      angleDeg: segmentAngleDeg(from, to),
    });
  }
  if (closed && points.length >= 3) {
    const from = points[points.length - 1];
    const to = points[0];
    segs.push({
      index: points.length - 1,
      from,
      to,
      lengthM: distance(from, to),
      angleDeg: segmentAngleDeg(from, to),
    });
  }
  return segs;
}

export function getCorners(points: PlanPoint[], closed: boolean): CornerInfo[] {
  if (points.length < 3) return [];
  const corners: CornerInfo[] = [];
  const n = points.length;

  for (let i = 0; i < n; i++) {
    if (!closed && (i === 0 || i === n - 1)) continue;
    const prev = points[(i - 1 + n) % n];
    const curr = points[i];
    const next = points[(i + 1) % n];
    const angle = vertexAngleDeg(prev, curr, next);
    const dev = Math.abs(angle - 90);
    corners.push({
      index: i,
      point: curr,
      angleDeg: angle,
      deviationFrom90: dev,
      isSquare: dev <= 1.5,
    });
  }
  return corners;
}

export function calculatePerimeter(points: PlanPoint[], closed: boolean): number {
  return getSegments(points, closed).reduce((sum, s) => sum + s.lengthM, 0);
}

/** Área en m² usando la fórmula del cordón (Shoelace) */
export function calculateArea(points: PlanPoint[], closed: boolean): number {
  if (points.length < 3 || !closed) return 0;
  let area2 = 0;
  for (let i = 0; i < points.length; i++) {
    const p1 = points[i];
    const p2 = points[(i + 1) % points.length];
    area2 += p1.x * p2.y - p2.x * p1.y;
  }
  return Math.abs(area2) / 2;
}

/**
 * Calculadora de escuadra 3-4-5 para personas sin conocimientos de construcción.
 */
export function calculate345(
  sideA: number,
  sideB: number,
  measuredDiagonal?: number
): Square345Result {
  const idealDiagonal = Math.hypot(sideA, sideB);

  if (measuredDiagonal === undefined || !Number.isFinite(measuredDiagonal) || measuredDiagonal <= 0) {
    return {
      sideA,
      sideB,
      idealDiagonal,
      status: 'guide',
      headline: `Diagonal ideal: ${idealDiagonal.toFixed(2)} m`,
      instruction: `Mide ${sideA.toFixed(2)} m por un lado y ${sideB.toFixed(2)} m por el otro. Ajusta el ángulo hasta que la distancia entre ambos extremos sea exactamente ${idealDiagonal.toFixed(2)} m.`,
    };
  }

  // Ley de cosenos: c^2 = a^2 + b^2 - 2ab cos(theta)
  const cosTheta = (sideA * sideA + sideB * sideB - measuredDiagonal * measuredDiagonal) / (2 * sideA * sideB);
  const clamped = Math.max(-1, Math.min(1, cosTheta));
  const actualAngleDeg = Math.acos(clamped) * RAD_TO_DEG;
  const deviationDeg = actualAngleDeg - 90;
  const diffCm = (measuredDiagonal - idealDiagonal) * 100;

  if (Math.abs(diffCm) <= 0.8 || Math.abs(deviationDeg) <= 0.4) {
    return {
      sideA,
      sideB,
      idealDiagonal,
      measuredDiagonal,
      actualAngleDeg,
      deviationDeg,
      diffCm,
      status: 'perfect',
      headline: '¡Escuadra perfecta (90°)!',
      instruction: `Tu esquina mide ${actualAngleDeg.toFixed(1)}°. Está perfectamente alineada y lista para marcar.`,
    };
  }

  if (diffCm < 0) {
    const moveCm = Math.abs(diffCm);
    return {
      sideA,
      sideB,
      idealDiagonal,
      measuredDiagonal,
      actualAngleDeg,
      deviationDeg,
      diffCm,
      status: 'closed',
      headline: `Esquina muy cerrada (${actualAngleDeg.toFixed(1)}°)`,
      instruction: `Abre la esquina unos ${moveCm.toFixed(1)} cm hacia afuera hasta que la diagonal llegue a ${idealDiagonal.toFixed(2)} m.`,
    };
  }

  const moveCm = Math.abs(diffCm);
  return {
    sideA,
    sideB,
    idealDiagonal,
    measuredDiagonal,
    actualAngleDeg,
    deviationDeg,
    diffCm,
    status: 'open',
    headline: `Esquina muy abierta (${actualAngleDeg.toFixed(1)}°)`,
    instruction: `Cierra la esquina unos ${moveCm.toFixed(1)} cm hacia adentro hasta que la diagonal baje a ${idealDiagonal.toFixed(2)} m.`,
  };
}

/**
 * Calcula el ángulo de inclinación desde apuntar recto al suelo (0 rad = recto abajo, PI/2 = horizonte)
 * a partir del vector de gravedad normalizado (funciona igual en m/s² o en g).
 */
export function tiltFromGravity(ax: number, ay: number, az: number): {
  tiltFromDownRad: number;
  rollDeg: number;
  slopePercent: number;
  pointingAtFloor: boolean;
} {
  const mag = Math.hypot(ax, ay, az);
  if (mag < 1e-4) {
    return { tiltFromDownRad: Math.PI / 4, rollDeg: 0, slopePercent: 0, pointingAtFloor: true };
  }
  const nx = ax / mag;
  const ny = ay / mag;
  const nz = az / mag;

  // En iOS portrait: arriba del teléfono = +Y, pantalla hacia usuario = +Z.
  // Cuando el teléfono está plano mirando al suelo: ny ≈ 0, nz ≈ -1 -> atan2(0, 1) = 0 rad.
  // Cuando está vertical mirando al horizonte: ny ≈ -1, nz ≈ 0 -> atan2(1, 0) = PI/2 rad.
  const tiltFromDownRad = Math.atan2(-ny, -nz);
  const rollRad = Math.atan2(nx, Math.hypot(ny, nz));
  const rollDeg = rollRad * RAD_TO_DEG;
  const slopePercent = Math.abs(Math.tan(rollRad)) * 100;
  const pointingAtFloor = tiltFromDownRad > 2 * DEG_TO_RAD && tiltFromDownRad < 88.5 * DEG_TO_RAD;

  return { tiltFromDownRad, rollDeg, slopePercent, pointingAtFloor };
}

/**
 * Proyección trigonométrica del punto del suelo al que apunta la mira de la cámara.
 * - phoneHeightM: altura a la que el usuario sostiene el iPhone (ej. 1.35 m).
 * - tiltFromVerticalDownRad: ángulo desde apuntar recto hacia el suelo (0 rad = recto abajo, PI/2 = horizonte).
 * - headingRad: rumbo horizontal del teléfono (en radianes).
 */
export function projectFloorPointFromCamera(
  phoneHeightM: number,
  tiltFromVerticalDownRad: number,
  headingRad: number
): { x: number; y: number; groundDistanceM: number; valid: boolean } {
  const minTilt = 2 * DEG_TO_RAD;
  const maxTilt = 88.5 * DEG_TO_RAD;
  if (tiltFromVerticalDownRad < minTilt || tiltFromVerticalDownRad > maxTilt) {
    return { x: 0, y: 0, groundDistanceM: 0, valid: false };
  }

  const groundDistanceM = Math.min(35, Math.max(0.1, phoneHeightM * Math.tan(tiltFromVerticalDownRad)));
  const x = round3(groundDistanceM * Math.sin(headingRad));
  const y = round3(groundDistanceM * Math.cos(headingRad));
  return { x, y, groundDistanceM: round3(groundDistanceM), valid: true };
}

/**
 * Proyecta un punto 3D del suelo (x, y, z=0) a coordenadas de pantalla (sx, sy) sobre la cámara en vivo,
 * igual que el efecto de cinta métrica flotante de la app Medidas de iPhone.
 */
export function projectWorldFloorToScreen(
  point: { x: number; y: number },
  cameraHeightM: number,
  camYawRad: number,
  camTiltFromDownRad: number,
  screenWidth: number,
  screenHeight: number,
  hfovDeg = 52,
  vfovDeg = 68
): { sx: number; sy: number; visible: boolean } {
  const horizDist = Math.hypot(point.x, point.y);
  const azPt = Math.atan2(point.x, point.y);
  const elPt = Math.atan2(cameraHeightM, Math.max(0.05, horizDist)); // ángulo hacia abajo desde horizonte
  const elCam = Math.PI / 2 - camTiltFromDownRad;

  let dAz = azPt - camYawRad;
  while (dAz > Math.PI) dAz -= 2 * Math.PI;
  while (dAz < -Math.PI) dAz += 2 * Math.PI;

  const dEl = elPt - elCam;
  const halfH = (hfovDeg * DEG_TO_RAD) / 2;
  const halfV = (vfovDeg * DEG_TO_RAD) / 2;

  const visible = Math.abs(dAz) < halfH * 1.45 && Math.abs(dEl) < halfV * 1.45;
  const sx = screenWidth / 2 + (dAz / halfH) * (screenWidth / 2);
  const sy = screenHeight / 2 + (dEl / halfV) * (screenHeight / 2);

  return { sx, sy, visible };
}

export function formatLength(meters: number, unit: LengthUnit = 'm'): string {
  if (unit === 'cm') {
    return `${(meters * 100).toFixed(1)} cm`;
  }
  return `${meters.toFixed(2)} m`;
}

export function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
