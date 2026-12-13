export type LengthUnit = 'm' | 'cm';

export interface PlanPoint {
  id: string;
  /** Coordenada X en metros (este / derecha) */
  x: number;
  /** Coordenada Y en metros (norte / arriba) */
  y: number;
  label?: string;
}

export interface GpsAnchor {
  latitude: number;
  longitude: number;
  /** Orientación del eje +Y del plano respecto al Norte (en grados, 0 = Norte) */
  bearingDeg: number;
}

export interface FloorPlan {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  points: PlanPoint[];
  closed: boolean;
  unit: LengthUnit;
  gpsAnchor?: GpsAnchor;
}

export interface SegmentInfo {
  index: number;
  from: PlanPoint;
  to: PlanPoint;
  lengthM: number;
  angleDeg: number;
}

export interface CornerInfo {
  index: number;
  point: PlanPoint;
  /** Ángulo interno/entre segmentos en grados (0..180) */
  angleDeg: number;
  /** Desviación absoluta respecto a 90° */
  deviationFrom90: number;
  /** True si está dentro de ±1.5° de 90° */
  isSquare: boolean;
}

export interface Square345Result {
  sideA: number;
  sideB: number;
  idealDiagonal: number;
  measuredDiagonal?: number;
  actualAngleDeg?: number;
  deviationDeg?: number;
  diffCm?: number;
  status: 'guide' | 'perfect' | 'open' | 'closed';
  headline: string;
  instruction: string;
}
