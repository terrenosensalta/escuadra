import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { DeviceMotion } from 'expo-sensors';
import * as Haptics from 'expo-haptics';
import Svg, { Circle, Line, Path, Polygon, Rect, Text as SvgText } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import { COLORS } from '../theme';
import { usePlan } from '../context/PlanContext';
import {
  calculate345,
  makeId,
  normalizeAngleDelta,
  RAD_TO_DEG,
} from '../utils/geometry';

type SquareMode = 'gyro' | 'rule345';

interface Props {
  onGoToPlan: () => void;
}

export function SquareHelperScreen({ onGoToPlan }: Props) {
  const { setPoints } = usePlan();
  const [mode, setMode] = useState<SquareMode>('gyro');

  // --- MODO GIROSCOPIO 90° ---
  const [yawDeg, setYawDeg] = useState(0);
  const [rollDeg, setRollDeg] = useState(0);
  const [pitchDeg, setPitchDeg] = useState(0);
  const [baseYaw, setBaseYaw] = useState<number | null>(null);
  const lastLockRef = useRef(false);

  // --- MODO REGLA 3-4-5 ---
  const [sideA, setSideA] = useState('3.00');
  const [sideB, setSideB] = useState('4.00');
  const [diagMeasured, setDiagMeasured] = useState('');

  useEffect(() => {
    let sub: { remove: () => void } | null = null;
    DeviceMotion.isAvailableAsync()
      .then((avail) => {
        if (!avail) return;
        DeviceMotion.setUpdateInterval(60);
        sub = DeviceMotion.addListener((data) => {
          if (!data.rotation) return;
          const { alpha, beta, gamma } = data.rotation;
          setYawDeg((((-alpha * RAD_TO_DEG) % 360) + 360) % 360);
          setPitchDeg(beta * RAD_TO_DEG);
          setRollDeg(gamma * RAD_TO_DEG);
        });
      })
      .catch(() => {});
    return () => {
      sub?.remove();
    };
  }, []);

  const deltaDeg = useMemo(() => {
    if (baseYaw === null) return 0;
    return normalizeAngleDelta(yawDeg - baseYaw);
  }, [yawDeg, baseYaw]);

  const absAngle = Math.abs(deltaDeg);
  const diffTo90 = Math.abs(absAngle - 90);
  const isLocked90 = baseYaw !== null && diffTo90 <= 1.0;
  const isClose90 = baseYaw !== null && diffTo90 <= 4.0 && !isLocked90;

  useEffect(() => {
    if (isLocked90 && !lastLockRef.current) {
      lastLockRef.current = true;
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    } else if (!isLocked90) {
      lastLockRef.current = false;
    }
  }, [isLocked90]);

  const result345 = useMemo(() => {
    const a = parseFloat(sideA.replace(',', '.'));
    const b = parseFloat(sideB.replace(',', '.'));
    const d = diagMeasured.trim() ? parseFloat(diagMeasured.replace(',', '.')) : undefined;
    if (!Number.isFinite(a) || a <= 0 || !Number.isFinite(b) || b <= 0) {
      return null;
    }
    return calculate345(a, b, d);
  }, [sideA, sideB, diagMeasured]);

  const handleCreateSquareInPlan = () => {
    const a = parseFloat(sideA.replace(',', '.'));
    const b = parseFloat(sideB.replace(',', '.'));
    if (!Number.isFinite(a) || a <= 0 || !Number.isFinite(b) || b <= 0) {
      Alert.alert('Medidas inválidas', 'Escribe números mayores a 0 para Lado A y Lado B.');
      return;
    }
    setPoints(
      [
        { id: makeId('pt'), x: 0, y: 0, label: 'Esquina' },
        { id: makeId('pt'), x: a, y: 0, label: 'Lado A' },
        { id: makeId('pt'), x: a, y: b, label: 'Opuesto' },
        { id: makeId('pt'), x: 0, y: b, label: 'Lado B' },
      ],
      true
    );
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    onGoToPlan();
  };

  // Coordenadas para la aguja del transportador SVG
  const needleRad = ((deltaDeg - 90) * Math.PI) / 180;
  const needleX = 110 + 78 * Math.cos(needleRad);
  const needleY = 110 + 78 * Math.sin(needleRad);

  const statusColor = isLocked90
    ? COLORS.squareGreen
    : isClose90
    ? COLORS.measureYellow
    : COLORS.accentBlue;

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Asistente de Escuadra</Text>
      <Text style={styles.subtitle}>
        Haz esquinas perfectamente rectas (90°) sin saber de construcción.
      </Text>

      {/* Selector de modo */}
      <View style={styles.segmentBar}>
        <TouchableOpacity
          style={[styles.segmentBtn, mode === 'gyro' && styles.segmentBtnActive]}
          onPress={() => setMode('gyro')}
        >
          <Ionicons name="compass-outline" size={18} color={COLORS.white} />
          <Text style={styles.segmentText}>Con el iPhone (90°)</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.segmentBtn, mode === 'rule345' && styles.segmentBtnActive]}
          onPress={() => setMode('rule345')}
        >
          <Ionicons name="triangle-outline" size={18} color={COLORS.white} />
          <Text style={styles.segmentText}>Con cinta (3-4-5)</Text>
        </TouchableOpacity>
      </View>

      {mode === 'gyro' ? (
        <View style={styles.card}>
          {/* Pasos simples */}
          <View style={styles.stepBox}>
            <Text style={styles.stepText}>
              1. Apoya el borde largo del iPhone sobre tu primera línea o pared y toca{' '}
              <Text style={{ color: COLORS.measureYellow, fontWeight: '700' }}>
                Fijar Línea Base
              </Text>
              .
            </Text>
            <Text style={styles.stepText}>
              2. Gira el iPhone hasta que el indicador se ponga{' '}
              <Text style={{ color: COLORS.squareGreen, fontWeight: '700' }}>VERDE en 90.0°</Text>.
            </Text>
          </View>

          {/* Dial visual de escuadra */}
          <View style={styles.dialContainer}>
            <Svg width={220} height={220}>
              <Circle
                cx={110}
                cy={110}
                r={92}
                stroke={COLORS.border}
                strokeWidth={4}
                fill={COLORS.bg}
              />
              {/* Línea base (0°) */}
              <Line
                x1={110}
                y1={110}
                x2={110}
                y2={22}
                stroke={COLORS.textMuted}
                strokeWidth={2}
                strokeDasharray="4,4"
              />
              {/* Marcas objetivo 90° izquierda y derecha */}
              <Line x1={22} y1={110} x2={42} y2={110} stroke={COLORS.squareGreen} strokeWidth={4} />
              <Line x1={178} y1={110} x2={198} y2={110} stroke={COLORS.squareGreen} strokeWidth={4} />
              <SvgText x={110} y={16} fill={COLORS.textMuted} fontSize={11} textAnchor="middle">
                0° Base
              </SvgText>
              <SvgText x={206} y={114} fill={COLORS.squareGreen} fontSize={11} fontWeight="700">
                90°
              </SvgText>
              <SvgText x={4} y={114} fill={COLORS.squareGreen} fontSize={11} fontWeight="700">
                90°
              </SvgText>

              {/* Cuadrito de escuadra cuando está en 90° */}
              {isLocked90 && (
                <Rect
                  x={deltaDeg > 0 ? 110 : 94}
                  y={94}
                  width={16}
                  height={16}
                  stroke={COLORS.squareGreen}
                  strokeWidth={2.5}
                  fill="rgba(34,197,94,0.25)"
                />
              )}

              {/* Aguja actual */}
              {baseYaw !== null && (
                <Line
                  x1={110}
                  y1={110}
                  x2={needleX}
                  y2={needleY}
                  stroke={statusColor}
                  strokeWidth={5}
                  strokeLinecap="round"
                />
              )}
              <Circle cx={110} cy={110} r={8} fill={statusColor} />
            </Svg>

            <Text style={[styles.bigAngle, { color: statusColor }]}>
              {baseYaw === null ? '—' : `${absAngle.toFixed(1)}°`}
            </Text>
            <Text style={styles.angleHint}>
              {baseYaw === null
                ? 'Toca "Fijar Línea Base" para comenzar'
                : isLocked90
                ? '¡ESCUADRA PERFECTA! Marca esta línea ahora'
                : absAngle < 90
                ? `Gira ${(90 - absAngle).toFixed(1)}° más hacia afuera`
                : `Devuelve ${(absAngle - 90).toFixed(1)}° hacia adentro`}
            </Text>
          </View>

          {/* Nivel de burbuja simple */}
          <View style={styles.levelRow}>
            <Text style={styles.levelLabel}>Nivel del iPhone:</Text>
            <Text
              style={[
                styles.levelValue,
                Math.abs(rollDeg) < 3 && Math.abs(pitchDeg) < 10
                  ? { color: COLORS.squareGreen }
                  : { color: COLORS.measureYellow },
              ]}
            >
              {Math.abs(rollDeg) < 3 && Math.abs(pitchDeg) < 10
                ? 'Horizontal ✓'
                : `Inclinado (${rollDeg.toFixed(0)}°)`}
            </Text>
          </View>

          <View style={styles.actionRow}>
            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={() => {
                setBaseYaw(yawDeg);
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
              }}
            >
              <Ionicons name="locate-outline" size={20} color={COLORS.black} />
              <Text style={styles.primaryBtnText}>
                {baseYaw === null ? 'Fijar Línea Base (0°)' : 'Reiniciar Base (0°)'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : (
        /* MODO REGLA 3-4-5 GUIADA */
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Método infalible con cinta métrica</Text>
          <Text style={styles.cardDesc}>
            Es el truco que usan los arquitectos para que una esquina quede 100% recta sin
            herramientas caras.
          </Text>

          {/* Presets rápidos */}
          <View style={styles.presetRow}>
            {[
              { label: 'Chica (0.6×0.8m)', a: '0.60', b: '0.80' },
              { label: 'Media (1.5×2m)', a: '1.50', b: '2.00' },
              { label: 'Clásica (3×4m)', a: '3.00', b: '4.00' },
            ].map((p) => (
              <TouchableOpacity
                key={p.label}
                style={styles.presetChip}
                onPress={() => {
                  setSideA(p.a);
                  setSideB(p.b);
                  setDiagMeasured('');
                }}
              >
                <Text style={styles.presetChipText}>{p.label}</Text>
              </TouchableOpacity>
            ))}
          </View>

          <View style={styles.inputRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.inputLabel}>Lado A (metros)</Text>
              <TextInput
                style={styles.input}
                value={sideA}
                onChangeText={setSideA}
                keyboardType="decimal-pad"
                placeholder="3.00"
                placeholderTextColor={COLORS.textMuted}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.inputLabel}>Lado B (metros)</Text>
              <TextInput
                style={styles.input}
                value={sideB}
                onChangeText={setSideB}
                keyboardType="decimal-pad"
                placeholder="4.00"
                placeholderTextColor={COLORS.textMuted}
              />
            </View>
          </View>

          {/* Diagrama visual SVG del triángulo de escuadra */}
          {result345 && (
            <View style={styles.triangleBox}>
              <Svg width={240} height={150}>
                <Polygon
                  points="40,125 200,125 40,25"
                  fill="rgba(56,189,248,0.12)"
                  stroke={COLORS.accentBlue}
                  strokeWidth={2.5}
                />
                {/* Cuadrito de 90° */}
                <Path
                  d="M 40 110 L 55 110 L 55 125"
                  fill="none"
                  stroke={COLORS.squareGreen}
                  strokeWidth={2.5}
                />
                {/* Diagonal resaltada */}
                <Line
                  x1={40}
                  y1={25}
                  x2={200}
                  y2={125}
                  stroke={COLORS.measureYellow}
                  strokeWidth={3}
                  strokeDasharray="6,4"
                />
                <SvgText x={120} y={142} fill={COLORS.text} fontSize={12} textAnchor="middle">
                  {`Lado A: ${result345.sideA.toFixed(2)} m`}
                </SvgText>
                <SvgText x={22} y={78} fill={COLORS.text} fontSize={12} textAnchor="middle">
                  {`B\n${result345.sideB.toFixed(1)}m`}
                </SvgText>
                <SvgText
                  x={138}
                  y={64}
                  fill={COLORS.measureYellow}
                  fontSize={13}
                  fontWeight="800"
                >
                  {`Diag: ${result345.idealDiagonal.toFixed(2)} m`}
                </SvgText>
              </Svg>
            </View>
          )}

          {/* Comprobador en vivo: ¿cuánto te midió la diagonal? */}
          <View>
            <Text style={styles.inputLabel}>
              Opcional: ¿Cuánto te midió la diagonal con la cinta? (m)
            </Text>
            <TextInput
              style={styles.input}
              value={diagMeasured}
              onChangeText={setDiagMeasured}
              keyboardType="decimal-pad"
              placeholder={result345 ? `Ideal: ${result345.idealDiagonal.toFixed(2)}` : '5.00'}
              placeholderTextColor={COLORS.textMuted}
            />
          </View>

          {result345 && (
            <View
              style={[
                styles.verdictBox,
                result345.status === 'perfect' && { borderColor: COLORS.squareGreen },
                (result345.status === 'open' || result345.status === 'closed') && {
                  borderColor: COLORS.warnAmber,
                },
              ]}
            >
              <Text
                style={[
                  styles.verdictHeadline,
                  result345.status === 'perfect' && { color: COLORS.squareGreen },
                  (result345.status === 'open' || result345.status === 'closed') && {
                    color: COLORS.measureYellow,
                  },
                ]}
              >
                {result345.headline}
              </Text>
              <Text style={styles.verdictBody}>{result345.instruction}</Text>
            </View>
          )}

          <TouchableOpacity style={styles.primaryBtn} onPress={handleCreateSquareInPlan}>
            <Ionicons name="map-outline" size={20} color={COLORS.black} />
            <Text style={styles.primaryBtnText}>Crear rectángulo a escuadra en el Plano</Text>
          </TouchableOpacity>
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.bg },
  content: { padding: 16, paddingBottom: 36, gap: 14 },
  title: { color: COLORS.text, fontSize: 24, fontWeight: '800' },
  subtitle: { color: COLORS.textMuted, fontSize: 14, lineHeight: 20 },

  segmentBar: {
    flexDirection: 'row',
    backgroundColor: COLORS.surface,
    borderRadius: 14,
    padding: 4,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  segmentBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 10,
  },
  segmentBtnActive: { backgroundColor: COLORS.surfaceElevated },
  segmentText: { color: COLORS.white, fontSize: 13.5, fontWeight: '700' },

  card: {
    backgroundColor: COLORS.surface,
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: COLORS.border,
    gap: 14,
  },
  cardTitle: { color: COLORS.text, fontSize: 17, fontWeight: '700' },
  cardDesc: { color: COLORS.textMuted, fontSize: 13.5, lineHeight: 19 },

  stepBox: {
    backgroundColor: COLORS.bg,
    borderRadius: 12,
    padding: 12,
    gap: 6,
  },
  stepText: { color: COLORS.text, fontSize: 13, lineHeight: 19 },

  dialContainer: { alignItems: 'center', gap: 6 },
  bigAngle: { fontSize: 42, fontWeight: '800', marginTop: 4 },
  angleHint: { color: COLORS.text, fontSize: 14, fontWeight: '600', textAlign: 'center' },

  levelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    backgroundColor: COLORS.bg,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
  },
  levelLabel: { color: COLORS.textMuted, fontSize: 13.5 },
  levelValue: { fontSize: 13.5, fontWeight: '700' },

  actionRow: { flexDirection: 'row', gap: 10 },
  primaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: COLORS.measureYellow,
    paddingVertical: 14,
    borderRadius: 14,
  },
  primaryBtnText: { color: COLORS.black, fontSize: 15, fontWeight: '800' },

  presetRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  presetChip: {
    backgroundColor: COLORS.surfaceElevated,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  presetChipText: { color: COLORS.text, fontSize: 12, fontWeight: '600' },

  inputRow: { flexDirection: 'row', gap: 12 },
  inputLabel: { color: COLORS.textMuted, fontSize: 12.5, marginBottom: 6, fontWeight: '600' },
  input: {
    backgroundColor: COLORS.bg,
    color: COLORS.text,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 16,
    fontWeight: '700',
  },

  triangleBox: {
    alignItems: 'center',
    backgroundColor: COLORS.bg,
    borderRadius: 14,
    paddingVertical: 8,
  },
  verdictBox: {
    backgroundColor: COLORS.bg,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1.5,
    borderColor: COLORS.accentBlue,
    gap: 4,
  },
  verdictHeadline: { color: COLORS.accentBlue, fontSize: 16, fontWeight: '800' },
  verdictBody: { color: COLORS.text, fontSize: 13.5, lineHeight: 20 },
});
