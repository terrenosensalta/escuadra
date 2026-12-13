import React, { useMemo, useState } from 'react';
import {
  Alert,
  LayoutChangeEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import Svg, { Circle, G, Line, Polygon, Rect, Text as SvgText } from 'react-native-svg';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { COLORS } from '../theme';
import { usePlan } from '../context/PlanContext';
import {
  calculateArea,
  calculatePerimeter,
  formatLength,
  getCorners,
  getSegments,
  round3,
  snapPointToOrtho,
} from '../utils/geometry';

type Direction = 'up' | 'right' | 'down' | 'left';

interface Props {
  onGoToExport: () => void;
}

export function FloorPlanScreen({ onGoToExport }: Props) {
  const {
    currentPlan,
    setPlanName,
    setUnit,
    addPoint,
    undoLastPoint,
    clearPoints,
    toggleClosed,
    applyAutoSquare,
    saveCurrentPlan,
  } = usePlan();

  const [canvasSize, setCanvasSize] = useState({ width: 340, height: 320 });
  const [snapOrtho, setSnapOrtho] = useState(true);
  const [direction, setDirection] = useState<Direction>('right');
  const [lengthInput, setLengthInput] = useState('3.00');

  const segments = useMemo(
    () => getSegments(currentPlan.points, currentPlan.closed),
    [currentPlan.points, currentPlan.closed]
  );
  const corners = useMemo(
    () => getCorners(currentPlan.points, currentPlan.closed),
    [currentPlan.points, currentPlan.closed]
  );
  const perimeter = useMemo(
    () => calculatePerimeter(currentPlan.points, currentPlan.closed),
    [currentPlan.points, currentPlan.closed]
  );
  const area = useMemo(
    () => calculateArea(currentPlan.points, currentPlan.closed),
    [currentPlan.points, currentPlan.closed]
  );

  // Transformación de coordenadas del mundo (metros) -> pantalla (píxeles SVG)
  const viewport = useMemo(() => {
    const pad = 42;
    const w = Math.max(100, canvasSize.width);
    const h = Math.max(100, canvasSize.height);

    if (currentPlan.points.length === 0) {
      return {
        scale: 35,
        offsetX: w / 2,
        offsetY: h / 2,
      };
    }

    const xs = currentPlan.points.map((p) => p.x);
    const ys = currentPlan.points.map((p) => p.y);
    const minX = Math.min(...xs, 0);
    const maxX = Math.max(...xs, 1);
    const minY = Math.min(...ys, 0);
    const maxY = Math.max(...ys, 1);

    const spanX = Math.max(2, maxX - minX);
    const spanY = Math.max(2, maxY - minY);
    const scale = Math.min((w - pad * 2) / spanX, (h - pad * 2) / spanY);

    const midX = (minX + maxX) / 2;
    const midY = (minY + maxY) / 2;

    return {
      scale,
      offsetX: w / 2 - midX * scale,
      offsetY: h / 2 + midY * scale,
    };
  }, [currentPlan.points, canvasSize]);

  const worldToScreen = (x: number, y: number) => ({
    sx: viewport.offsetX + x * viewport.scale,
    sy: viewport.offsetY - y * viewport.scale,
  });

  const screenToWorld = (sx: number, sy: number) => ({
    x: round3((sx - viewport.offsetX) / viewport.scale),
    y: round3((viewport.offsetY - sy) / viewport.scale),
  });

  const handleCanvasTap = (evt: { nativeEvent: { locationX: number; locationY: number } }) => {
    const { locationX, locationY } = evt.nativeEvent;
    const raw = screenToWorld(locationX, locationY);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});

    if (currentPlan.points.length === 0) {
      addPoint(0, 0, 'P1');
      return;
    }

    const prev = currentPlan.points[currentPlan.points.length - 1];
    if (snapOrtho) {
      const snapped = snapPointToOrtho(prev, raw, 14, false);
      addPoint(snapped.x, snapped.y);
    } else {
      addPoint(raw.x, raw.y);
    }
  };

  const handleAddDirectionalWall = () => {
    const len = parseFloat(lengthInput.replace(',', '.'));
    if (!Number.isFinite(len) || len <= 0) {
      Alert.alert('Medida inválida', 'Ingresa una distancia mayor a 0 metros.');
      return;
    }
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});

    let baseX = 0;
    let baseY = 0;
    if (currentPlan.points.length === 0) {
      addPoint(0, 0, 'P1');
    } else {
      const last = currentPlan.points[currentPlan.points.length - 1];
      baseX = last.x;
      baseY = last.y;
    }

    const dx = direction === 'right' ? len : direction === 'left' ? -len : 0;
    const dy = direction === 'up' ? len : direction === 'down' ? -len : 0;
    addPoint(round3(baseX + dx), round3(baseY + dy));
  };

  const handleSave = async () => {
    if (currentPlan.points.length < 2) {
      Alert.alert('Plano vacío', 'Agrega al menos 2 puntos antes de guardar.');
      return;
    }
    await saveCurrentPlan();
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    Alert.alert('Guardado', `El plano "${currentPlan.name}" se guardó correctamente.`);
  };

  const onCanvasLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setCanvasSize({ width, height });
  };

  const polygonPointsStr = useMemo(() => {
    if (!currentPlan.closed || currentPlan.points.length < 3) return '';
    return currentPlan.points
      .map((p) => {
        const s = worldToScreen(p.x, p.y);
        return `${s.sx.toFixed(1)},${s.sy.toFixed(1)}`;
      })
      .join(' ');
  }, [currentPlan.points, currentPlan.closed, viewport]);

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {/* Encabezado: Nombre del plano + Unidad */}
      <View style={styles.headerRow}>
        <TextInput
          style={styles.nameInput}
          value={currentPlan.name}
          onChangeText={setPlanName}
          placeholder="Nombre del plano"
          placeholderTextColor={COLORS.textMuted}
        />
        <TouchableOpacity
          style={styles.unitBtn}
          onPress={() => setUnit(currentPlan.unit === 'm' ? 'cm' : 'm')}
        >
          <Text style={styles.unitBtnText}>{currentPlan.unit.toUpperCase()}</Text>
        </TouchableOpacity>
      </View>

      {/* Tarjetas de resumen (Perímetro, Área, Esquinas a 90°) */}
      <View style={styles.statsRow}>
        <View style={styles.statCard}>
          <Text style={styles.statLabel}>Perímetro</Text>
          <Text style={styles.statValue}>{formatLength(perimeter, currentPlan.unit)}</Text>
        </View>
        <View style={styles.statCard}>
          <Text style={styles.statLabel}>Área</Text>
          <Text style={styles.statValue}>
            {currentPlan.closed ? `${area.toFixed(2)} m²` : '—'}
          </Text>
        </View>
        <View style={styles.statCard}>
          <Text style={styles.statLabel}>A escuadra</Text>
          <Text style={[styles.statValue, { color: COLORS.squareGreen }]}>
            {corners.length > 0
              ? `${corners.filter((c) => c.isSquare).length}/${corners.length}`
              : '—'}
          </Text>
        </View>
      </View>

      {/* LIENZO INTERACTIVO DEL PLANO */}
      <View style={styles.canvasCard} onLayout={onCanvasLayout}>
        <Pressable style={styles.canvasPressable} onPress={handleCanvasTap}>
          {/* Sin toques en el dibujo: si no, tocar sobre una línea da coordenadas equivocadas */}
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <Svg width={canvasSize.width} height={canvasSize.height}>
            {/* Fondo cuadrícula tipo plano */}
            {Array.from({ length: 14 }).map((_, i) => {
              const x = (i * canvasSize.width) / 13;
              return (
                <Line
                  key={`gv_${i}`}
                  x1={x}
                  y1={0}
                  x2={x}
                  y2={canvasSize.height}
                  stroke="rgba(148,163,184,0.09)"
                  strokeWidth={1}
                />
              );
            })}
            {Array.from({ length: 12 }).map((_, i) => {
              const y = (i * canvasSize.height) / 11;
              return (
                <Line
                  key={`gh_${i}`}
                  x1={0}
                  y1={y}
                  x2={canvasSize.width}
                  y2={y}
                  stroke="rgba(148,163,184,0.09)"
                  strokeWidth={1}
                />
              );
            })}

            {/* Relleno del polígono si está cerrado */}
            {currentPlan.closed && polygonPointsStr.length > 0 && (
              <Polygon
                points={polygonPointsStr}
                fill="rgba(56, 189, 248, 0.14)"
                stroke="none"
              />
            )}

            {/* Paredes y cotas */}
            {segments.map((seg) => {
              const a = worldToScreen(seg.from.x, seg.from.y);
              const b = worldToScreen(seg.to.x, seg.to.y);
              const mx = (a.sx + b.sx) / 2;
              const my = (a.sy + b.sy) / 2;
              return (
                <G key={`seg_${seg.index}`}>
                  <Line
                    x1={a.sx}
                    y1={a.sy}
                    x2={b.sx}
                    y2={b.sy}
                    stroke={COLORS.measureYellow}
                    strokeWidth={3}
                  />
                  <Rect
                    x={mx - 30}
                    y={my - 11}
                    width={60}
                    height={20}
                    rx={8}
                    fill="rgba(11,17,32,0.9)"
                  />
                  <SvgText
                    x={mx}
                    y={my + 3}
                    fill={COLORS.white}
                    fontSize={10.5}
                    fontWeight="700"
                    textAnchor="middle"
                  >
                    {formatLength(seg.lengthM, currentPlan.unit)}
                  </SvgText>
                </G>
              );
            })}

            {/* Ángulos de esquina */}
            {corners.map((c) => {
              const s = worldToScreen(c.point.x, c.point.y);
              return (
                <SvgText
                  key={`cor_${c.index}`}
                  x={s.sx}
                  y={s.sy + 20}
                  fill={c.isSquare ? COLORS.squareGreen : COLORS.warnAmber}
                  fontSize={10}
                  fontWeight="700"
                  textAnchor="middle"
                >
                  {`${c.angleDeg.toFixed(0)}°${c.isSquare ? '✓' : ''}`}
                </SvgText>
              );
            })}

            {/* Puntos / Vértices */}
            {currentPlan.points.map((pt, i) => {
              const s = worldToScreen(pt.x, pt.y);
              return (
                <G key={pt.id}>
                  <Circle
                    cx={s.sx}
                    cy={s.sy}
                    r={6.5}
                    fill={COLORS.accentBlue}
                    stroke={COLORS.white}
                    strokeWidth={1.8}
                  />
                  <SvgText
                    x={s.sx}
                    y={s.sy - 10}
                    fill={COLORS.text}
                    fontSize={10.5}
                    fontWeight="700"
                    textAnchor="middle"
                  >
                    {pt.label || `P${i + 1}`}
                  </SvgText>
                </G>
              );
            })}
          </Svg>
          </View>

          {currentPlan.points.length === 0 && (
            <View pointerEvents="none" style={styles.emptyOverlay}>
              <Ionicons name="hand-left-outline" size={30} color={COLORS.textMuted} />
              <Text style={styles.emptyText}>
                Toca aquí para dibujar puntos o usa las flechas de abajo para poner medidas exactas
              </Text>
            </View>
          )}
        </Pressable>
      </View>

      {/* Barra de herramientas del plano */}
      <View style={styles.toolbar}>
        <TouchableOpacity
          style={[styles.toolBtn, styles.toolBtnHighlight]}
          onPress={() => {
            applyAutoSquare();
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
          }}
        >
          <Ionicons name="sparkles-outline" size={18} color={COLORS.squareGreen} />
          <Text style={[styles.toolBtnText, { color: COLORS.squareGreen }]}>Alinear a 90°</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.toolBtn, snapOrtho && { borderColor: COLORS.accentBlue }]}
          onPress={() => setSnapOrtho((v) => !v)}
        >
          <Ionicons name="magnet-outline" size={18} color={COLORS.accentBlue} />
          <Text style={styles.toolBtnText}>Imán: {snapOrtho ? 'ON' : 'OFF'}</Text>
        </TouchableOpacity>

        <TouchableOpacity style={styles.toolBtn} onPress={toggleClosed}>
          <Ionicons
            name={currentPlan.closed ? 'lock-open-outline' : 'git-commit-outline'}
            size={18}
            color={COLORS.measureYellow}
          />
          <Text style={styles.toolBtnText}>
            {currentPlan.closed ? 'Abrir' : 'Cerrar plano'}
          </Text>
        </TouchableOpacity>
      </View>

      <View style={styles.toolbar}>
        <TouchableOpacity style={styles.toolBtn} onPress={undoLastPoint}>
          <Ionicons name="arrow-undo-outline" size={18} color={COLORS.text} />
          <Text style={styles.toolBtnText}>Deshacer</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.toolBtn}
          onPress={() =>
            Alert.alert('Limpiar plano', '¿Borrar todos los puntos actuales?', [
              { text: 'Cancelar', style: 'cancel' },
              { text: 'Borrar', style: 'destructive', onPress: clearPoints },
            ])
          }
        >
          <Ionicons name="trash-outline" size={18} color={COLORS.dangerRed} />
          <Text style={[styles.toolBtnText, { color: COLORS.dangerRed }]}>Limpiar</Text>
        </TouchableOpacity>

        <TouchableOpacity style={styles.toolBtn} onPress={handleSave}>
          <Ionicons name="save-outline" size={18} color={COLORS.text} />
          <Text style={styles.toolBtnText}>Guardar</Text>
        </TouchableOpacity>
      </View>

      {/* Panel para principiantes: Agregar pared recta por dirección y medida */}
      <View style={styles.builderCard}>
        <Text style={styles.builderTitle}>Agregar pared recta (100% alineada)</Text>
        <Text style={styles.builderSub}>
          Elige hacia dónde va la pared, escribe cuántos metros mide y toca Agregar:
        </Text>

        <View style={styles.dirRow}>
          {(
            [
              { id: 'up', icon: 'arrow-up', label: 'Arriba' },
              { id: 'right', icon: 'arrow-forward', label: 'Derecha' },
              { id: 'down', icon: 'arrow-down', label: 'Abajo' },
              { id: 'left', icon: 'arrow-back', label: 'Izquierda' },
            ] as const
          ).map((d) => (
            <TouchableOpacity
              key={d.id}
              style={[styles.dirBtn, direction === d.id && styles.dirBtnActive]}
              onPress={() => setDirection(d.id)}
            >
              <Ionicons
                name={d.icon}
                size={18}
                color={direction === d.id ? COLORS.black : COLORS.text}
              />
              <Text
                style={[
                  styles.dirBtnText,
                  direction === d.id && { color: COLORS.black },
                ]}
              >
                {d.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        <View style={styles.addRow}>
          <TextInput
            style={styles.lenInput}
            value={lengthInput}
            onChangeText={setLengthInput}
            keyboardType="decimal-pad"
            placeholder="Metros (ej. 3.50)"
            placeholderTextColor={COLORS.textMuted}
          />
          <TouchableOpacity style={styles.addWallBtn} onPress={handleAddDirectionalWall}>
            <Ionicons name="add-circle-outline" size={20} color={COLORS.black} />
            <Text style={styles.addWallBtnText}>Agregar pared</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Botón directo a Exportar CAD / KML */}
      <TouchableOpacity style={styles.exportCta} onPress={onGoToExport}>
        <Ionicons name="share-outline" size={20} color={COLORS.black} />
        <Text style={styles.exportCtaText}>Exportar plano a CAD (.dxf) o Google Earth (.kml)</Text>
      </TouchableOpacity>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.bg },
  content: { padding: 14, paddingBottom: 34, gap: 12 },
  headerRow: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  nameInput: {
    flex: 1,
    backgroundColor: COLORS.surface,
    color: COLORS.text,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 16,
    fontWeight: '700',
  },
  unitBtn: {
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
  },
  unitBtnText: { color: COLORS.measureYellow, fontWeight: '800', fontSize: 14 },

  statsRow: { flexDirection: 'row', gap: 8 },
  statCard: {
    flex: 1,
    backgroundColor: COLORS.surface,
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
  },
  statLabel: { color: COLORS.textMuted, fontSize: 11.5, fontWeight: '600' },
  statValue: { color: COLORS.text, fontSize: 16, fontWeight: '800', marginTop: 2 },

  canvasCard: {
    height: 310,
    backgroundColor: '#0E172A',
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    overflow: 'hidden',
  },
  canvasPressable: { flex: 1 },
  emptyOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 28,
    gap: 8,
  },
  emptyText: { color: COLORS.textMuted, textAlign: 'center', fontSize: 13.5, lineHeight: 20 },

  toolbar: { flexDirection: 'row', gap: 8 },
  toolBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingVertical: 10,
    borderRadius: 12,
  },
  toolBtnHighlight: { borderColor: COLORS.squareGreen },
  toolBtnText: { color: COLORS.text, fontSize: 12.5, fontWeight: '700' },

  builderCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
    gap: 10,
  },
  builderTitle: { color: COLORS.text, fontSize: 15.5, fontWeight: '700' },
  builderSub: { color: COLORS.textMuted, fontSize: 12.5 },
  dirRow: { flexDirection: 'row', gap: 6 },
  dirBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    gap: 2,
  },
  dirBtnActive: {
    backgroundColor: COLORS.measureYellow,
    borderColor: COLORS.measureYellow,
  },
  dirBtnText: { color: COLORS.text, fontSize: 11, fontWeight: '700' },
  addRow: { flexDirection: 'row', gap: 8 },
  lenInput: {
    flex: 1,
    backgroundColor: COLORS.bg,
    color: COLORS.text,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
    fontWeight: '700',
  },
  addWallBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: COLORS.accentBlue,
    paddingHorizontal: 16,
    borderRadius: 12,
    justifyContent: 'center',
  },
  addWallBtnText: { color: COLORS.black, fontSize: 14, fontWeight: '800' },

  exportCta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: COLORS.measureYellow,
    paddingVertical: 14,
    borderRadius: 14,
  },
  exportCtaText: { color: COLORS.black, fontSize: 14.5, fontWeight: '800' },
});
