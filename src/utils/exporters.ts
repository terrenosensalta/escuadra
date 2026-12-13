import type { FloorPlan, GpsAnchor } from '../types/plan';
import {
  calculateArea,
  calculatePerimeter,
  DEG_TO_RAD,
  getCorners,
  getSegments,
} from './geometry';

/**
 * Genera un archivo DXF estándar (AutoCAD R12 / AC1009) en metros,
 * compatible con AutoCAD, LibreCAD, QCAD, SketchUp, DraftSight y Fusion 360.
 */
export function generateDXF(plan: FloorPlan): string {
  const segments = getSegments(plan.points, plan.closed);
  const corners = getCorners(plan.points, plan.closed);
  const perimeter = calculatePerimeter(plan.points, plan.closed);
  const area = calculateArea(plan.points, plan.closed);

  const lines: string[] = [];
  const push = (code: number, value: string | number) => {
    lines.push(String(code));
    lines.push(String(value));
  };

  // HEADER
  push(0, 'SECTION');
  push(2, 'HEADER');
  push(9, '$ACADVER');
  push(1, 'AC1009');
  push(9, '$INSUNITS');
  push(70, 6); // 6 = Metros
  push(0, 'ENDSEC');

  // TABLES (Capas organizadas)
  push(0, 'SECTION');
  push(2, 'TABLES');
  push(0, 'TABLE');
  push(2, 'LAYER');
  push(70, 4);

  const layers = [
    { name: 'PAREDES', color: 7 },  // Blanco
    { name: 'PUNTOS', color: 3 },   // Verde
    { name: 'COTAS', color: 2 },    // Amarillo
    { name: 'ESCUADRA', color: 4 }, // Cian
  ];

  for (const layer of layers) {
    push(0, 'LAYER');
    push(2, layer.name);
    push(70, 0);
    push(62, layer.color);
    push(6, 'CONTINUOUS');
  }

  push(0, 'ENDTAB');
  push(0, 'ENDSEC');

  // ENTITIES
  push(0, 'SECTION');
  push(2, 'ENTITIES');

  // 1. Líneas de paredes
  for (const seg of segments) {
    push(0, 'LINE');
    push(8, 'PAREDES');
    push(10, seg.from.x.toFixed(4));
    push(20, seg.from.y.toFixed(4));
    push(30, '0.0');
    push(11, seg.to.x.toFixed(4));
    push(21, seg.to.y.toFixed(4));
    push(31, '0.0');

    // Etiqueta con longitud en el punto medio
    const mx = (seg.from.x + seg.to.x) / 2;
    const my = (seg.from.y + seg.to.y) / 2;
    push(0, 'TEXT');
    push(8, 'COTAS');
    push(10, mx.toFixed(4));
    push(20, (my + 0.12).toFixed(4));
    push(30, '0.0');
    push(40, '0.18');
    push(1, `${seg.lengthM.toFixed(2)} m`);
  }

  // 2. Puntos / Vértices
  plan.points.forEach((pt, idx) => {
    const label = pt.label || `P${idx + 1}`;
    push(0, 'CIRCLE');
    push(8, 'PUNTOS');
    push(10, pt.x.toFixed(4));
    push(20, pt.y.toFixed(4));
    push(30, '0.0');
    push(40, '0.08');

    push(0, 'TEXT');
    push(8, 'PUNTOS');
    push(10, (pt.x + 0.1).toFixed(4));
    push(20, (pt.y + 0.1).toFixed(4));
    push(30, '0.0');
    push(40, '0.16');
    push(1, sanitizeDxfText(label));
  });

  // 3. Ángulos de escuadra en esquinas
  for (const c of corners) {
    push(0, 'TEXT');
    push(8, 'ESCUADRA');
    push(10, (c.point.x - 0.15).toFixed(4));
    push(20, (c.point.y - 0.22).toFixed(4));
    push(30, '0.0');
    push(40, '0.14');
    push(1, `${c.angleDeg.toFixed(1)} deg${c.isSquare ? ' [OK]' : ''}`);
  }

  // 4. Cuadro de resumen debajo del plano
  if (plan.points.length > 0) {
    const minX = Math.min(...plan.points.map((p) => p.x));
    const minY = Math.min(...plan.points.map((p) => p.y));
    const summaryText = plan.closed
      ? `${sanitizeDxfText(plan.name)} | Perimetro: ${perimeter.toFixed(2)} m | Area: ${area.toFixed(2)} m2`
      : `${sanitizeDxfText(plan.name)} | Longitud total: ${perimeter.toFixed(2)} m`;

    push(0, 'TEXT');
    push(8, 'COTAS');
    push(10, minX.toFixed(4));
    push(20, (minY - 0.6).toFixed(4));
    push(30, '0.0');
    push(40, '0.22');
    push(1, summaryText);
  }

  push(0, 'ENDSEC');
  push(0, 'EOF');

  return lines.join('\r\n') + '\r\n';
}

function sanitizeDxfText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, '');
}

/**
 * Convierte un punto local en metros (x = Este, y = Norte) a coordenadas WGS84 (lat, lon),
 * aplicando una rotación opcional `bearingDeg` en sentido horario respecto al Norte.
 */
export function localMetersToLatLon(
  x: number,
  y: number,
  anchor: GpsAnchor
): { latitude: number; longitude: number } {
  const rad = anchor.bearingDeg * DEG_TO_RAD;
  // Rotar (x, y) por el rumbo (bearing horario)
  const eastM = x * Math.cos(rad) + y * Math.sin(rad);
  const northM = -x * Math.sin(rad) + y * Math.cos(rad);

  const metersPerDegLat = 111320;
  const metersPerDegLon = 111320 * Math.cos(anchor.latitude * DEG_TO_RAD);

  return {
    latitude: anchor.latitude + northM / metersPerDegLat,
    longitude: anchor.longitude + eastM / (Math.abs(metersPerDegLon) < 1e-6 ? 1 : metersPerDegLon),
  };
}

/**
 * Genera un archivo KML 2.2 válido para Google Earth, QGIS o Google My Maps.
 */
export function generateKML(plan: FloorPlan, anchor: GpsAnchor): string {
  const segments = getSegments(plan.points, plan.closed);
  const perimeter = calculatePerimeter(plan.points, plan.closed);
  const area = calculateArea(plan.points, plan.closed);

  const geoPoints = plan.points.map((pt, idx) => ({
    label: pt.label || `P${idx + 1}`,
    ...localMetersToLatLon(pt.x, pt.y, anchor),
  }));

  const coordList = geoPoints
    .map((g) => `${g.longitude.toFixed(7)},${g.latitude.toFixed(7)},0`)
    .concat(
      plan.closed && geoPoints.length >= 3
        ? [`${geoPoints[0].longitude.toFixed(7)},${geoPoints[0].latitude.toFixed(7)},0`]
        : []
    )
    .join(' ');

  const segmentSummary = segments
    .map((s, i) => `Tramo ${i + 1}: ${s.lengthM.toFixed(2)} m`)
    .join('\n');

  const description = [
    `Plano creado con Escuadra Pro`,
    `Perímetro / Longitud: ${perimeter.toFixed(2)} m`,
    plan.closed ? `Área: ${area.toFixed(2)} m²` : `Polilínea abierta`,
    '',
    segmentSummary,
  ].join('\n');

  const geometryXml =
    plan.closed && geoPoints.length >= 3
      ? `      <Polygon>
        <tessellate>1</tessellate>
        <outerBoundaryIs>
          <LinearRing>
            <coordinates>${coordList}</coordinates>
          </LinearRing>
        </outerBoundaryIs>
      </Polygon>`
      : `      <LineString>
        <tessellate>1</tessellate>
        <coordinates>${coordList}</coordinates>
      </LineString>`;

  const placemarksXml = geoPoints
    .map(
      (g) => `    <Placemark>
      <name>${escapeXml(g.label)}</name>
      <Point>
        <coordinates>${g.longitude.toFixed(7)},${g.latitude.toFixed(7)},0</coordinates>
      </Point>
    </Placemark>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${escapeXml(plan.name)}</name>
    <description>${escapeXml(description)}</description>
    <Style id="escuadraPlanStyle">
      <LineStyle>
        <color>ff22c55e</color>
        <width>3</width>
      </LineStyle>
      <PolyStyle>
        <color>4d22c55e</color>
      </PolyStyle>
    </Style>
    <Placemark>
      <name>${escapeXml(plan.name)}</name>
      <description>${escapeXml(description)}</description>
      <styleUrl>#escuadraPlanStyle</styleUrl>
${geometryXml}
    </Placemark>
${placemarksXml}
  </Document>
</kml>
`;
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
