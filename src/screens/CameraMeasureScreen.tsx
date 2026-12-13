import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Image,
  LayoutChangeEvent,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { Accelerometer, DeviceMotion } from 'expo-sensors';
import * as Haptics from 'expo-haptics';
import Svg, { Circle, G, Line, Polyline, Rect, Text as SvgText } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import { COLORS } from '../theme';
import { usePlan } from '../context/PlanContext';
import { PlanPoint } from '../types/plan';
import {
  ARKitMeasureNativeView,
  ARKitMeasureUpdateEvent,
  ARKitMeasureViewRef,
  ARKitPointsChangedEvent,
  isNativeARKitAvailable,
} from '../../modules/arkit-measure';
import {
  DEG_TO_RAD,
  distance,
  formatLength,
  makeId,
  normalizeAngleDelta,
  projectFloorPointFromCamera,
  projectWorldFloorToScreen,
  RAD_TO_DEG,
  round3,
  snapPointToOrtho,
  snapPointToPreviousSegment,
  tiltFromGravity,
} from '../utils/geometry';

type CameraMode = 'live' | 'laser' | 'photo';

interface WorldFloorPoint {
  id: string;
  label: string;
  /** Coordenadas del suelo respecto al usuario (en metros) para proyectar sobre la cámara */
  wx: number;
  wy: number;
}

interface PhotoPoint {
  px: number;
  py: number;
}

interface Props {
  onGoToPlan: () => void;
}

export function CameraMeasureScreen({ onGoToPlan }: Props) {
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView | null>(null);
  const arRef = useRef<ARKitMeasureViewRef | null>(null);
  const { currentPlan, setPoints } = usePlan();

  // Estado del motor nativo ARKit + LiDAR (activo automáticamente en Development/Production Build iOS)
  const [arSurfaceFound, setArSurfaceFound] = useState(false);
  const [arLiveDistM, setArLiveDistM] = useState<number | null>(null);
  const [arAngleDeg, setArAngleDeg] = useState<number | null>(null);
  const [arIsSquare90, setArIsSquare90] = useState(false);
  const [arHasLiDAR, setArHasLiDAR] = useState(false);
  const [arPoints2D, setArPoints2D] = useState<{ x: number; y: number; label: string }[]>([]);
  const [showArLaser, setShowArLaser] = useState(true);

  const [mode, setMode] = useState<CameraMode>('live');
  const [phoneHeightM, setPhoneHeightM] = useState(1.35);
  const [snapOrtho, setSnapOrtho] = useState(true);
  const [stageSize, setStageSize] = useState({ width: 390, height: 700 });

  // Sensores suavizados en tiempo real
  const [yawDeg, setYawDeg] = useState(0);
  const [tiltDownRad, setTiltDownRad] = useState(0.95);
  const [rollDeg, setRollDeg] = useState(0);
  const [slopePct, setSlopePct] = useState(0);
  const [pointingAtFloor, setPointingAtFloor] = useState(true);
  const [sensorReady, setSensorReady] = useState(false);

  // Refs de suavizado (low-pass filter para que no tiemble la medida)
  const smoothTiltRef = useRef(0.95);
  const smoothRollRef = useRef(0);
  const smoothYawSinRef = useRef(0);
  const smoothYawCosRef = useRef(1);

  // Línea base para escuadra 90° en vivo sobre cámara y modo Láser
  const [baseYawDeg, setBaseYawDeg] = useState<number | null>(null);
  const lastHapticSquareRef = useRef(false);
  const lastHapticLevelRef = useRef(false);

  // Puntos capturados en vivo (coordenadas del suelo en metros)
  const [worldPoints, setWorldPoints] = useState<WorldFloorPoint[]>([]);

  // Modal para ajustar/calibrar la última medida con cinta métrica
  const [adjustModalVisible, setAdjustModalVisible] = useState(false);
  const [adjustMetersInput, setAdjustMetersInput] = useState('');

  // Modal de calibración de profundidad/altura en 1 toque
  const [depthCalVisible, setDepthCalVisible] = useState(false);
  const [depthCalDistInput, setDepthCalDistInput] = useState('2.00');
  const [isDepthCalibrated, setIsDepthCalibrated] = useState(false);

  // Estado del modo Foto + Puntos
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const [calPoints, setCalPoints] = useState<PhotoPoint[]>([]);
  const [calModalVisible, setCalModalVisible] = useState(false);
  const [calMetersInput, setCalMetersInput] = useState('0.297');
  const [pixelsPerMeter, setPixelsPerMeter] = useState<number | null>(null);
  const [photoPoints, setPhotoPoints] = useState<PhotoPoint[]>([]);

  useEffect(() => {
    let motionSub: { remove: () => void } | null = null;
    let accelSub: { remove: () => void } | null = null;
    let gotGravityFromMotion = false;

    const alphaFilter = 0.65; // respuesta rápida para que el punto no se retrase al mover el iPhone

    const applyGravity = (ax: number, ay: number, az: number) => {
      const g = tiltFromGravity(ax, ay, az);
      smoothTiltRef.current =
        smoothTiltRef.current * (1 - alphaFilter) + g.tiltFromDownRad * alphaFilter;
      smoothRollRef.current =
        smoothRollRef.current * (1 - alphaFilter) + g.rollDeg * alphaFilter;

      setTiltDownRad(smoothTiltRef.current);
      setRollDeg(smoothRollRef.current);
      setSlopePct(g.slopePercent);
      setPointingAtFloor(g.pointingAtFloor);
      setSensorReady(true);
    };

    DeviceMotion.isAvailableAsync()
      .then((avail) => {
        if (avail) {
          DeviceMotion.setUpdateInterval(50);
          motionSub = DeviceMotion.addListener((data) => {
            if (data.rotation && Number.isFinite(data.rotation.alpha)) {
              const rawYawRad = -data.rotation.alpha;
              smoothYawSinRef.current =
                smoothYawSinRef.current * (1 - alphaFilter) + Math.sin(rawYawRad) * alphaFilter;
              smoothYawCosRef.current =
                smoothYawCosRef.current * (1 - alphaFilter) + Math.cos(rawYawRad) * alphaFilter;
              const deg =
                ((Math.atan2(smoothYawSinRef.current, smoothYawCosRef.current) * RAD_TO_DEG) %
                  360 +
                  360) %
                360;
              setYawDeg(deg);
            }

            if (data.accelerationIncludingGravity) {
              const { x, y, z } = data.accelerationIncludingGravity;
              if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
                gotGravityFromMotion = true;
                applyGravity(x, y, z);
              }
            }
          });
        }
      })
      .catch(() => {});

    // Respaldo con Acelerómetro directo si DeviceMotion no entrega gravedad en algún iPhone
    Accelerometer.isAvailableAsync()
      .then((avail) => {
        if (!avail) return;
        Accelerometer.setUpdateInterval(60);
        accelSub = Accelerometer.addListener(({ x, y, z }) => {
          if (!gotGravityFromMotion) {
            applyGravity(x, y, z);
          }
        });
      })
      .catch(() => {});

    return () => {
      motionSub?.remove();
      accelSub?.remove();
    };
  }, []);

  const yawRad = yawDeg * DEG_TO_RAD;

  // Proyección actual del punto del suelo al que apunta la retícula central
  const liveAim = useMemo(
    () => projectFloorPointFromCamera(phoneHeightM, tiltDownRad, yawRad),
    [phoneHeightM, tiltDownRad, yawRad]
  );

  // Ángulo relativo a la última línea / pared base (para escuadra 90° y 45°)
  const relativeAngle = useMemo(() => {
    if (baseYawDeg === null) return null;
    return normalizeAngleDelta(yawDeg - baseYawDeg);
  }, [yawDeg, baseYawDeg]);

  const isAtSquare90 =
    relativeAngle !== null && Math.abs(Math.abs(relativeAngle) - 90) <= 1.2;
  const isAtAngle45 =
    relativeAngle !== null && Math.abs(Math.abs(relativeAngle) - 45) <= 1.2;
  const isLevel = Math.abs(rollDeg) <= 0.8;

  // Vibración háptica al clavar 90°
  useEffect(() => {
    if (isAtSquare90 && !lastHapticSquareRef.current) {
      lastHapticSquareRef.current = true;
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    } else if (!isAtSquare90) {
      lastHapticSquareRef.current = false;
    }
  }, [isAtSquare90]);

  // Vibración háptica al nivelar en modo Láser
  useEffect(() => {
    if (mode === 'laser' && isLevel && !lastHapticLevelRef.current) {
      lastHapticLevelRef.current = true;
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    } else if (!isLevel) {
      lastHapticLevelRef.current = false;
    }
  }, [mode, isLevel]);

  // Distancia en vivo desde el último punto marcado hasta donde apunta la mira
  const livePreviewDistance = useMemo(() => {
    if (!liveAim.valid || worldPoints.length === 0) return null;
    const last = worldPoints[worldPoints.length - 1];
    return distance({ x: last.wx, y: last.wy }, { x: liveAim.x, y: liveAim.y });
  }, [liveAim, worldPoints]);

  // Proyección de todos los puntos guardados a pantalla (efecto cinta métrica AR de iPhone)
  const projectedScreenPoints = useMemo(() => {
    return worldPoints.map((pt) => ({
      ...pt,
      ...projectWorldFloorToScreen(
        { x: pt.wx, y: pt.wy },
        phoneHeightM,
        yawRad,
        tiltDownRad,
        stageSize.width,
        stageSize.height
      ),
    }));
  }, [worldPoints, phoneHeightM, yawRad, tiltDownRad, stageSize]);

  // Al salir del modo Medir la vista ARKit se desmonta y pierde sus puntos: limpiamos su estado
  useEffect(() => {
    if (mode === 'live') return;
    setArPoints2D([]);
    setArLiveDistM(null);
    setArAngleDeg(null);
    setArIsSquare90(false);
    setArSurfaceFound(false);
  }, [mode]);

  // Con ARKit los puntos viven en la vista nativa; sin ARKit, en worldPoints
  const livePointCount = isNativeARKitAvailable ? arPoints2D.length : worldPoints.length;
  const liveIsSquare90 = isNativeARKitAvailable ? arIsSquare90 : isAtSquare90;

  const handleArMeasureUpdate = (e: ARKitMeasureUpdateEvent) => {
    const d = e.nativeEvent;
    setArSurfaceFound(d.surfaceFound);
    setArLiveDistM(d.liveDistanceM !== undefined ? d.liveDistanceM : null);
    setArAngleDeg(d.angleDeg !== undefined ? d.angleDeg : null);
    setArIsSquare90(d.isSquare90);
    setArHasLiDAR(d.hasLiDAR);
  };

  const handleArPointsChanged = (e: ARKitPointsChangedEvent) => {
    setArPoints2D(e.nativeEvent.points || []);
  };

  const handleDropLivePoint = async () => {
    if (isNativeARKitAvailable && arRef.current) {
      const res = await arRef.current.addPoint();
      if (!res?.ok) {
        Alert.alert(
          'Escaneando superficie...',
          'Mueve suavemente el iPhone apuntando al piso o pared hasta que aparezca el anillo blanco.'
        );
      }
      return;
    }

    if (!liveAim.valid) {
      Alert.alert(
        'Apunta hacia el suelo o base de la pared',
        'Mantén el iPhone apuntando por debajo del horizonte (hacia el zócalo o esquina del suelo) y toca +.'
      );
      return;
    }

    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});

    if (worldPoints.length === 0) {
      setBaseYawDeg(yawDeg);
      setWorldPoints([
        {
          id: makeId('wpt'),
          label: 'P1',
          wx: liveAim.x,
          wy: liveAim.y,
        },
      ]);
      return;
    }

    const prev = worldPoints[worldPoints.length - 1];
    let nextX = liveAim.x;
    let nextY = liveAim.y;

    // El imán se alinea a la pared anterior; la primera pared queda tal como se midió
    if (snapOrtho && worldPoints.length >= 2) {
      const beforePrev = worldPoints[worldPoints.length - 2];
      const snapped = snapPointToPreviousSegment(
        { x: beforePrev.wx, y: beforePrev.wy },
        { x: prev.wx, y: prev.wy },
        { x: liveAim.x, y: liveAim.y },
        12
      );
      nextX = snapped.x;
      nextY = snapped.y;
    }

    const newPt: WorldFloorPoint = {
      id: makeId('wpt'),
      label: `P${worldPoints.length + 1}`,
      wx: round3(nextX),
      wy: round3(nextY),
    };
    setWorldPoints((arr) => [...arr, newPt]);
    setBaseYawDeg(yawDeg);
  };

  // Calibración rápida de profundidad al piso: calcula la altura efectiva exacta H = d_real / tan(tilt)
  const handleConfirmDepthCal = () => {
    const knownDist = parseFloat(depthCalDistInput.replace(',', '.'));
    if (!Number.isFinite(knownDist) || knownDist < 0.2 || knownDist > 20) {
      Alert.alert('Distancia inválida', 'Ingresa una distancia entre 0.20 m y 20 m (ej. 1.00 o 2.00).');
      return;
    }
    const tanVal = Math.tan(tiltDownRad);
    if (!pointingAtFloor || tanVal <= 0.05) {
      Alert.alert(
        'Apunta al punto de referencia en el piso',
        'Mantén la mira apuntando al punto a esa distancia en el piso mientras tocas Calibrar.'
      );
      return;
    }
    const calibratedH = Math.max(0.4, Math.min(2.6, round3(knownDist / tanVal)));
    setPhoneHeightM(calibratedH);
    setIsDepthCalibrated(true);
    setDepthCalVisible(false);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
  };

  // Permite corregir el último tramo con una medida real y auto-calibrar la altura de la cámara
  const handleConfirmAdjustSegment = () => {
    const realMeters = parseFloat(adjustMetersInput.replace(',', '.'));
    if (!Number.isFinite(realMeters) || realMeters <= 0 || worldPoints.length < 2) {
      Alert.alert('Medida inválida', 'Ingresa una medida en metros mayor a 0 (ej. 3.20).');
      return;
    }
    const prev = worldPoints[worldPoints.length - 2];
    const curr = worldPoints[worldPoints.length - 1];
    const currentDist = distance({ x: prev.wx, y: prev.wy }, { x: curr.wx, y: curr.wy });
    if (currentDist > 0.05) {
      const scale = realMeters / currentDist;
      // Ajustamos la posición del último punto y también afinamos la altura estimada del teléfono
      const updatedCurr: WorldFloorPoint = {
        ...curr,
        wx: round3(prev.wx + (curr.wx - prev.wx) * scale),
        wy: round3(prev.wy + (curr.wy - prev.wy) * scale),
      };
      setWorldPoints((arr) => [...arr.slice(0, -1), updatedCurr]);
      if (worldPoints.length === 2) {
        setPhoneHeightM((h) => Math.max(0.5, Math.min(2.4, round3(h * scale))));
      }
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    }
    setAdjustModalVisible(false);
  };

  const handleUndoLive = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    if (isNativeARKitAvailable && arRef.current) {
      arRef.current.undoLastPoint().catch(() => {});
      return;
    }
    setWorldPoints((arr) => {
      const next = arr.slice(0, -1);
      if (next.length === 0) setBaseYawDeg(null);
      return next;
    });
  };

  const handleSendLiveToPlan = async () => {
    if (isNativeARKitAvailable && arRef.current) {
      const pts = await arRef.current.getPoints2D();
      if (pts.length < 2) {
        Alert.alert('Marca al menos 2 puntos', 'Apunta a cada esquina y presiona +.');
        return;
      }
      const planPoints: PlanPoint[] = pts.map((pt, i) => ({
        id: makeId('pt'),
        x: round3(pt.x),
        y: round3(pt.y),
        label: pt.label || `P${i + 1}`,
      }));
      setPoints(planPoints, planPoints.length >= 3);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      onGoToPlan();
      return;
    }

    if (worldPoints.length < 2) {
      Alert.alert(
        'Marca al menos 2 puntos',
        'Apunta la mira a la 1ª esquina del suelo, toca +, luego apunta a la 2ª esquina y toca +.'
      );
      return;
    }
    const origin = worldPoints[0];
    const planPoints: PlanPoint[] = worldPoints.map((pt, i) => ({
      id: makeId('pt'),
      x: round3(pt.wx - origin.wx),
      y: round3(pt.wy - origin.wy),
      label: pt.label || `P${i + 1}`,
    }));
    setPoints(planPoints, planPoints.length >= 3);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    onGoToPlan();
  };

  // --- MODO FOTO + PUNTOS ---
  const handleCapturePhoto = async () => {
    if (!cameraRef.current) return;
    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
      const pic = await cameraRef.current.takePictureAsync({ quality: 0.75 });
      if (pic?.uri) {
        setPhotoUri(pic.uri);
        setCalPoints([]);
        setPixelsPerMeter(null);
        setPhotoPoints([]);
      }
    } catch {
      Alert.alert('Error de cámara', 'No se pudo capturar la foto. Intenta de nuevo.');
    }
  };

  const handlePhotoTap = (evt: { nativeEvent: { locationX: number; locationY: number } }) => {
    const { locationX: px, locationY: py } = evt.nativeEvent;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});

    if (pixelsPerMeter === null) {
      if (calPoints.length === 0) {
        setCalPoints([{ px, py }]);
      } else if (calPoints.length === 1) {
        setCalPoints([calPoints[0], { px, py }]);
        setCalModalVisible(true);
      }
      return;
    }

    if (photoPoints.length === 0) {
      setPhotoPoints([{ px, py }]);
      return;
    }

    const prev = photoPoints[photoPoints.length - 1];
    let finalPt = { px, py };
    if (snapOrtho) {
      const snapped = snapPointToOrtho({ x: prev.px, y: prev.py }, { x: px, y: py }, 10, false);
      finalPt = { px: snapped.x, py: snapped.y };
    }
    setPhotoPoints((arr) => [...arr, finalPt]);
  };

  const confirmCalibration = () => {
    const realMeters = parseFloat(calMetersInput.replace(',', '.'));
    if (!Number.isFinite(realMeters) || realMeters <= 0 || calPoints.length < 2) {
      Alert.alert('Medida inválida', 'Ingresa un número mayor a 0 (en metros, ej: 0.30 o 2.00).');
      return;
    }
    const pxDist = Math.hypot(
      calPoints[1].px - calPoints[0].px,
      calPoints[1].py - calPoints[0].py
    );
    if (pxDist < 8) {
      Alert.alert('Puntos muy juntos', 'Marca 2 puntos más separados para calibrar bien.');
      setCalPoints([]);
      setCalModalVisible(false);
      return;
    }
    setPixelsPerMeter(pxDist / realMeters);
    setCalModalVisible(false);
  };

  const handleSendPhotoPointsToPlan = () => {
    if (!pixelsPerMeter || photoPoints.length < 2) {
      Alert.alert('Faltan puntos', 'Calibra la foto y marca al menos 2 puntos.');
      return;
    }
    const origin = photoPoints[0];
    const converted: PlanPoint[] = photoPoints.map((pt, i) => ({
      id: makeId('pt'),
      x: round3((pt.px - origin.px) / pixelsPerMeter),
      y: round3((origin.py - pt.py) / pixelsPerMeter),
      label: `P${i + 1}`,
    }));
    setPoints(converted, converted.length >= 3);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    onGoToPlan();
  };

  const onStageLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setStageSize({ width, height });
  };

  // Mini-mapa en vivo (esquina superior derecha cuando ya hay 2+ puntos)
  const miniMapPointsStr = useMemo(() => {
    if (worldPoints.length < 2) return '';
    const xs = worldPoints.map((p) => p.wx);
    const ys = worldPoints.map((p) => p.wy);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const span = Math.max(0.5, maxX - minX, maxY - minY);
    const pad = 10;
    const box = 76;
    const scale = (box - pad * 2) / span;
    return worldPoints
      .map((p) => {
        const mx = pad + (p.wx - minX) * scale;
        const my = box - pad - (p.wy - minY) * scale;
        return `${mx.toFixed(1)},${my.toFixed(1)}`;
      })
      .join(' ');
  }, [worldPoints]);

  // --- PERMISOS DE CÁMARA ---
  if (!permission) {
    return (
      <View style={styles.centerContainer}>
        <Text style={styles.infoText}>Cargando cámara...</Text>
      </View>
    );
  }

  if (!permission.granted) {
    return (
      <View style={styles.centerContainer}>
        <Ionicons name="camera-outline" size={64} color={COLORS.measureYellow} />
        <Text style={styles.permTitle}>Necesitamos acceso a la cámara</Text>
        <Text style={styles.permDesc}>
          Igual que la app Medidas del iPhone, usamos la cámara en vivo para apuntar puntos,
          medir distancias y alinear tus escuadras de construcción a 90°.
        </Text>
        <TouchableOpacity style={styles.primaryBtn} onPress={requestPermission}>
          <Text style={styles.primaryBtnText}>Permitir Cámara</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const centerX = stageSize.width / 2;
  const centerY = stageSize.height / 2;
  const lastProjected =
    projectedScreenPoints.length > 0
      ? projectedScreenPoints[projectedScreenPoints.length - 1]
      : null;

  const lastSegmentLength =
    worldPoints.length >= 2
      ? distance(
          { x: worldPoints[worldPoints.length - 2].wx, y: worldPoints[worldPoints.length - 2].wy },
          { x: worldPoints[worldPoints.length - 1].wx, y: worldPoints[worldPoints.length - 1].wy }
        )
      : null;

  return (
    <View style={styles.container} onLayout={onStageLayout}>
      {/* VISTA DE FOTO CONGELADA (Modo Foto + Puntos) */}
      {mode === 'photo' && photoUri ? (
        <View style={styles.photoStage}>
          <Pressable style={StyleSheet.absoluteFill} onPress={handlePhotoTap}>
            <Image source={{ uri: photoUri }} style={StyleSheet.absoluteFill} resizeMode="cover" />
            {/* Sin toques en el dibujo: si no, tocar sobre una línea da coordenadas equivocadas */}
            <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            <Svg width={stageSize.width} height={stageSize.height}>
              {calPoints.length === 2 && (
                <G>
                  <Line
                    x1={calPoints[0].px}
                    y1={calPoints[0].py}
                    x2={calPoints[1].px}
                    y2={calPoints[1].py}
                    stroke={COLORS.accentBlue}
                    strokeWidth={3}
                    strokeDasharray="6,4"
                  />
                  <Circle cx={calPoints[0].px} cy={calPoints[0].py} r={6} fill={COLORS.accentBlue} />
                  <Circle cx={calPoints[1].px} cy={calPoints[1].py} r={6} fill={COLORS.accentBlue} />
                </G>
              )}
              {calPoints.length === 1 && (
                <Circle cx={calPoints[0].px} cy={calPoints[0].py} r={7} fill={COLORS.accentBlue} />
              )}

              {photoPoints.map((pt, i) => {
                if (i === 0) return null;
                const prev = photoPoints[i - 1];
                const pxLen = Math.hypot(pt.px - prev.px, pt.py - prev.py);
                const meters = pixelsPerMeter ? pxLen / pixelsPerMeter : 0;
                const mx = (prev.px + pt.px) / 2;
                const my = (prev.py + pt.py) / 2;
                return (
                  <G key={`seg_${i}`}>
                    <Line
                      x1={prev.px}
                      y1={prev.py}
                      x2={pt.px}
                      y2={pt.py}
                      stroke={COLORS.measureYellow}
                      strokeWidth={3.5}
                    />
                    <Rect
                      x={mx - 36}
                      y={my - 14}
                      width={72}
                      height={24}
                      rx={12}
                      fill="rgba(11,17,32,0.88)"
                    />
                    <SvgText
                      x={mx}
                      y={my + 3}
                      fill={COLORS.white}
                      fontSize={12}
                      fontWeight="700"
                      textAnchor="middle"
                    >
                      {formatLength(meters, currentPlan.unit)}
                    </SvgText>
                  </G>
                );
              })}

              {photoPoints.map((pt, i) => (
                <G key={`pt_${i}`}>
                  <Circle
                    cx={pt.px}
                    cy={pt.py}
                    r={8}
                    fill={COLORS.measureYellow}
                    stroke={COLORS.black}
                    strokeWidth={2}
                  />
                  <SvgText
                    x={pt.px}
                    y={pt.py - 12}
                    fill={COLORS.white}
                    fontSize={11}
                    fontWeight="700"
                    textAnchor="middle"
                  >
                    {`P${i + 1}`}
                  </SvgText>
                </G>
              ))}
            </Svg>
            </View>
          </Pressable>

          <View style={styles.topOverlay}>
            <View style={styles.modeSwitch}>
              <TouchableOpacity style={styles.modePill} onPress={() => setMode('live')}>
                <Text style={styles.modePillText}>Medir</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.modePill} onPress={() => setMode('laser')}>
                <Text style={styles.modePillText}>Láser 90°</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modePill, styles.modePillActive]}
                onPress={() => setMode('photo')}
              >
                <Text style={styles.modePillText}>Foto</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.guideBanner}>
              <Text style={styles.guideBannerText}>
                {pixelsPerMeter === null
                  ? calPoints.length === 0
                    ? 'Paso 1: Toca el inicio de una referencia conocida (ej. hoja A4 o puerta)'
                    : 'Paso 1: Toca el final de esa referencia'
                  : 'Paso 2: Toca las esquinas en la foto para medir (Imán 90° activo)'}
              </Text>
            </View>
          </View>

          <View style={styles.bottomControls}>
            <TouchableOpacity
              style={styles.sideBtn}
              onPress={() => {
                setPhotoUri(null);
                setCalPoints([]);
                setPhotoPoints([]);
                setPixelsPerMeter(null);
              }}
            >
              <Ionicons name="camera-reverse-outline" size={22} color={COLORS.white} />
              <Text style={styles.sideBtnLabel}>Otra foto</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.sideBtn}
              onPress={() => setPhotoPoints((p) => p.slice(0, -1))}
            >
              <Ionicons name="arrow-undo-outline" size={22} color={COLORS.white} />
              <Text style={styles.sideBtnLabel}>Deshacer</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.sideBtn, snapOrtho && styles.sideBtnActive]}
              onPress={() => setSnapOrtho((v) => !v)}
            >
              <Ionicons
                name="magnet-outline"
                size={22}
                color={snapOrtho ? COLORS.squareGreen : COLORS.white}
              />
              <Text style={styles.sideBtnLabel}>Imán 90°</Text>
            </TouchableOpacity>

            <TouchableOpacity style={styles.sendPlanBtn} onPress={handleSendPhotoPointsToPlan}>
              <Ionicons name="map-outline" size={20} color={COLORS.black} />
              <Text style={styles.sendPlanText}>Al Plano</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : (
        /* VISTA DE CÁMARA EN VIVO: ARKIT NATIVO 6-DOF (BUILD iOS) O CÁMARA EXPO GO */
        <View style={styles.cameraContainer}>
          {mode === 'live' && isNativeARKitAvailable && ARKitMeasureNativeView ? (
            <ARKitMeasureNativeView
              ref={arRef}
              style={StyleSheet.absoluteFill}
              snapOrtho={snapOrtho}
              showLaserSquare={showArLaser}
              unit={currentPlan.unit}
              onMeasureUpdate={handleArMeasureUpdate}
              onPointsChanged={handleArPointsChanged}
            />
          ) : (
            <CameraView ref={cameraRef} style={StyleSheet.absoluteFill} facing="back" />
          )}

          {/* CAPA SVG EN VIVO SOBRE LA CÁMARA: CINTA MÉTRICA EXPO GO + LÁSER DE CONSTRUCCIÓN */}
          <Svg
            width={stageSize.width}
            height={stageSize.height}
            style={StyleSheet.absoluteFill}
            pointerEvents="none"
          >
            {/* MODO MEDIR (solo en Expo Go; en Build iOS ARKit dibuja en 3D real) */}
            {mode === 'live' && !isNativeARKitAvailable && (
              <G>
                {/* Segmentos ya fijados */}
                {projectedScreenPoints.map((pt, i) => {
                  if (i === 0) return null;
                  const prev = projectedScreenPoints[i - 1];
                  if (!pt.visible && !prev.visible) return null;
                  const segMeters = distance(
                    { x: prev.wx, y: prev.wy },
                    { x: pt.wx, y: pt.wy }
                  );
                  const mx = (prev.sx + pt.sx) / 2;
                  const my = (prev.sy + pt.sy) / 2;
                  return (
                    <G key={`ar_seg_${pt.id}`}>
                      <Line
                        x1={prev.sx}
                        y1={prev.sy}
                        x2={pt.sx}
                        y2={pt.sy}
                        stroke={COLORS.measureYellow}
                        strokeWidth={4}
                        strokeLinecap="round"
                      />
                      <Rect
                        x={mx - 36}
                        y={my - 13}
                        width={72}
                        height={24}
                        rx={12}
                        fill="rgba(11,17,32,0.9)"
                        stroke={COLORS.measureYellow}
                        strokeWidth={1}
                      />
                      <SvgText
                        x={mx}
                        y={my + 3}
                        fill={COLORS.white}
                        fontSize={12}
                        fontWeight="800"
                        textAnchor="middle"
                      >
                        {formatLength(segMeters, currentPlan.unit)}
                      </SvgText>
                    </G>
                  );
                })}

                {/* Línea elástica en vivo desde el último punto hasta la mira central */}
                {lastProjected && liveAim.valid && (
                  <Line
                    x1={lastProjected.sx}
                    y1={lastProjected.sy}
                    x2={centerX}
                    y2={centerY}
                    stroke={isAtSquare90 ? COLORS.squareGreen : COLORS.measureYellow}
                    strokeWidth={3}
                    strokeDasharray="8,6"
                  />
                )}

                {/* Puntos anclados en la vista de cámara */}
                {projectedScreenPoints.map((pt) =>
                  pt.visible ? (
                    <G key={`ar_pt_${pt.id}`}>
                      <Circle
                        cx={pt.sx}
                        cy={pt.sy}
                        r={8}
                        fill={COLORS.white}
                        stroke={COLORS.measureYellow}
                        strokeWidth={3}
                      />
                      <SvgText
                        x={pt.sx}
                        y={pt.sy - 13}
                        fill={COLORS.white}
                        fontSize={11}
                        fontWeight="800"
                        textAnchor="middle"
                      >
                        {pt.label}
                      </SvgText>
                    </G>
                  ) : null
                )}
              </G>
            )}

            {/* MODO LÁSER DE CONSTRUCCIÓN: Cruz láser autonivelante + plomada + escuadra 90° */}
            {mode === 'laser' && (
              <G>
                {/* Línea láser horizontal compensada por el ángulo de roll del iPhone */}
                <G origin={`${centerX}, ${centerY}`} rotation={-rollDeg}>
                  <Line
                    x1={-100}
                    y1={centerY}
                    x2={stageSize.width + 100}
                    y2={centerY}
                    stroke={isLevel ? COLORS.squareGreen : COLORS.dangerRed}
                    strokeWidth={isLevel ? 3 : 2}
                  />
                  {/* Línea plomada vertical (90° respecto al horizonte real) */}
                  <Line
                    x1={centerX}
                    y1={-100}
                    x2={centerX}
                    y2={stageSize.height + 100}
                    stroke={isLevel ? COLORS.squareGreen : COLORS.dangerRed}
                    strokeWidth={isLevel ? 3 : 2}
                    strokeDasharray={isLevel ? undefined : '8,6'}
                  />
                </G>

                {/* Referencia fija de pantalla para comparar el nivel */}
                <Line
                  x1={centerX - 60}
                  y1={centerY}
                  x2={centerX + 60}
                  y2={centerY}
                  stroke="rgba(255,255,255,0.45)"
                  strokeWidth={1.5}
                  strokeDasharray="4,4"
                />
                <Circle
                  cx={centerX}
                  cy={centerY}
                  r={22}
                  stroke={isAtSquare90 ? COLORS.squareGreen : COLORS.white}
                  strokeWidth={2}
                  fill="none"
                />
              </G>
            )}
          </Svg>

          {/* BARRA SUPERIOR */}
          <View style={styles.topOverlay}>
            <View style={styles.modeSwitch}>
              <TouchableOpacity
                style={[styles.modePill, mode === 'live' && styles.modePillActive]}
                onPress={() => setMode('live')}
              >
                <Text style={styles.modePillText}>Medir</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modePill, mode === 'laser' && styles.modePillActive]}
                onPress={() => setMode('laser')}
              >
                <Text style={styles.modePillText}>Láser 90°</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modePill, mode === 'photo' && styles.modePillActive]}
                onPress={() => setMode('photo')}
              >
                <Text style={styles.modePillText}>Foto</Text>
              </TouchableOpacity>
            </View>

            {/* HUD superior */}
            <View style={styles.hudRow}>
              {mode === 'live' && isNativeARKitAvailable && (
                <View style={[styles.hudBadge, { borderColor: COLORS.squareGreen }]}>
                  <Ionicons name="cube-outline" size={14} color={COLORS.squareGreen} />
                  <Text style={styles.hudText}>
                    {arHasLiDAR ? 'ARKit + LiDAR 3D' : 'ARKit 3D'}
                  </Text>
                </View>
              )}

              <View
                style={[
                  styles.hudBadge,
                  ((isNativeARKitAvailable ? arIsSquare90 : isAtSquare90) || isAtAngle45) &&
                    styles.hudBadgeGreen,
                ]}
              >
                <Ionicons
                  name={
                    (isNativeARKitAvailable ? arIsSquare90 : isAtSquare90)
                      ? 'checkmark-circle'
                      : 'compass-outline'
                  }
                  size={15}
                  color={
                    (isNativeARKitAvailable ? arIsSquare90 : isAtSquare90) || isAtAngle45
                      ? COLORS.black
                      : COLORS.measureYellow
                  }
                />
                <Text
                  style={[
                    styles.hudText,
                    ((isNativeARKitAvailable ? arIsSquare90 : isAtSquare90) || isAtAngle45) && {
                      color: COLORS.black,
                    },
                  ]}
                >
                  {isNativeARKitAvailable
                    ? arIsSquare90
                      ? '90.0° ¡ESCUADRA!'
                      : arAngleDeg !== null
                      ? `Ángulo ${arAngleDeg.toFixed(1)}°`
                      : arSurfaceFound
                      ? 'Superficie lista'
                      : 'Escaneando...'
                    : relativeAngle === null
                    ? `Rumbo ${yawDeg.toFixed(0)}°`
                    : isAtSquare90
                    ? '90.0° ¡ESCUADRA!'
                    : isAtAngle45
                    ? '45.0° ¡DIAGONAL!'
                    : `Giro ${Math.abs(relativeAngle).toFixed(1)}°`}
                </Text>
              </View>

              {mode === 'laser' ? (
                <View style={[styles.hudBadge, isLevel && styles.hudBadgeGreen]}>
                  <Text style={[styles.hudText, isLevel && { color: COLORS.black }]}>
                    {isLevel
                      ? 'NIVEL 0.0° ✓'
                      : `Desnivel ${Math.abs(rollDeg).toFixed(1)}° (${slopePct.toFixed(1)}%)`}
                  </Text>
                </View>
              ) : mode === 'live' && isNativeARKitAvailable ? (
                <TouchableOpacity
                  style={[styles.hudBadge, showArLaser && { borderColor: COLORS.squareGreen }]}
                  onPress={() => setShowArLaser((v) => !v)}
                >
                  <Text style={styles.hudText}>Láser 90°: {showArLaser ? 'ON' : 'OFF'}</Text>
                </TouchableOpacity>
              ) : (
                mode === 'live' && (
                  <>
                    <View style={styles.heightBadge}>
                      <TouchableOpacity
                        onPress={() => setPhoneHeightM((h) => Math.max(0.5, round3(h - 0.05)))}
                        style={styles.heightStep}
                      >
                        <Text style={styles.heightStepText}>-</Text>
                      </TouchableOpacity>
                      <Text style={styles.hudText}>Alt {phoneHeightM.toFixed(2)}m</Text>
                      <TouchableOpacity
                        onPress={() => setPhoneHeightM((h) => Math.min(2.2, round3(h + 0.05)))}
                        style={styles.heightStep}
                      >
                        <Text style={styles.heightStepText}>+</Text>
                      </TouchableOpacity>
                    </View>

                    <TouchableOpacity
                      style={[
                        styles.hudBadge,
                        isDepthCalibrated && { borderColor: COLORS.squareGreen },
                      ]}
                      onPress={() => setDepthCalVisible(true)}
                    >
                      <Ionicons
                        name={isDepthCalibrated ? 'checkmark-circle' : 'options-outline'}
                        size={14}
                        color={isDepthCalibrated ? COLORS.squareGreen : COLORS.accentBlue}
                      />
                      <Text style={styles.hudText}>
                        {isDepthCalibrated ? 'Calibrado' : 'Calibrar'}
                      </Text>
                    </TouchableOpacity>
                  </>
                )
              )}
            </View>

            {/* Guía clara en lenguaje simple */}
            <View style={styles.guideBanner}>
              <Text style={styles.guideBannerText}>
                {mode === 'photo'
                  ? 'Encuadra de frente y toma una foto para medir paredes o muebles con precisión'
                  : mode === 'laser'
                  ? baseYawDeg === null
                    ? 'Alinea la cruz láser con tu 1ª pared y toca "Fijar Pared 1" para sacar escuadra 90°'
                    : isAtSquare90
                    ? '¡ESCUADRA 90° EXACTA! Estás perpendicular a tu Pared 1'
                    : `Gira hasta llegar a 90° (actual: ${Math.abs(relativeAngle ?? 0).toFixed(1)}°) · Pendiente: ${slopePct.toFixed(1)}%`
                  : livePointCount === 0
                  ? 'Apunta el punto amarillo a la 1ª esquina del suelo y presiona +'
                  : liveIsSquare90
                  ? '¡A escuadra 90°! Presiona + para fijar esta esquina'
                  : `Mueve el iPhone a la esquina ${livePointCount + 1} y presiona +`}
              </Text>
            </View>
          </View>

          {/* MINI-PLANO EN VIVO (esquina derecha) */}
          {mode === 'live' && worldPoints.length >= 2 && (
            <View style={styles.miniMapBox}>
              <Svg width={76} height={76}>
                <Polyline
                  points={miniMapPointsStr}
                  fill="none"
                  stroke={COLORS.measureYellow}
                  strokeWidth={2.5}
                />
              </Svg>
              <Text style={styles.miniMapLabel}>{worldPoints.length} pts</Text>
            </View>
          )}

          {/* RETÍCULA CENTRAL ESTILO APP MEDIDAS DE IPHONE */}
          {mode === 'live' && (
            <View pointerEvents="none" style={styles.reticleWrapper}>
              {(isNativeARKitAvailable ? arLiveDistM : livePreviewDistance) !== null && (
                <View
                  style={[
                    styles.liveMeasurePill,
                    (isNativeARKitAvailable ? arIsSquare90 : isAtSquare90) && {
                      backgroundColor: COLORS.squareGreen,
                    },
                  ]}
                >
                  <Text style={styles.liveMeasureText}>
                    {formatLength(
                      (isNativeARKitAvailable ? arLiveDistM : livePreviewDistance) ?? 0,
                      currentPlan.unit
                    )}
                  </Text>
                </View>
              )}

              {!isNativeARKitAvailable && (
                <View
                  style={[
                    styles.reticleRing,
                    isAtSquare90 && { borderColor: COLORS.squareGreen, borderWidth: 3 },
                  ]}
                >
                  <View
                    style={[
                      styles.reticleDot,
                      isAtSquare90 && { backgroundColor: COLORS.squareGreen },
                    ]}
                  />
                </View>
              )}

              <Text style={styles.aimSubText}>
                {isNativeARKitAvailable
                  ? arSurfaceFound
                    ? `${arPoints2D.length} pts fijados en 3D`
                    : 'Mueve el iPhone suavemente para detectar superficie'
                  : !sensorReady
                  ? 'Iniciando sensores...'
                  : pointingAtFloor && liveAim.valid
                  ? `Piso a ${liveAim.groundDistanceM.toFixed(2)} m · Expo Go`
                  : 'Apunta hacia el piso (bajo el horizonte)'}
              </Text>
            </View>
          )}

          {/* Botón flotante para calibrar/ajustar el último tramo con cinta métrica */}
          {mode === 'live' && lastSegmentLength !== null && (
            <TouchableOpacity
              style={styles.calibratePill}
              onPress={() => {
                setAdjustMetersInput(lastSegmentLength.toFixed(2));
                setAdjustModalVisible(true);
              }}
            >
              <Ionicons name="create-outline" size={15} color={COLORS.measureYellow} />
              <Text style={styles.calibratePillText}>
                Último tramo: {formatLength(lastSegmentLength, currentPlan.unit)} · Ajustar
              </Text>
            </TouchableOpacity>
          )}

          {/* CONTROLES INFERIORES */}
          <View style={styles.bottomControls}>
            {mode === 'live' ? (
              <>
                <TouchableOpacity
                  style={styles.sideBtn}
                  onPress={handleUndoLive}
                  disabled={livePointCount === 0}
                >
                  <Ionicons
                    name="arrow-undo-outline"
                    size={22}
                    color={livePointCount > 0 ? COLORS.white : COLORS.textMuted}
                  />
                  <Text style={styles.sideBtnLabel}>
                    {livePointCount > 0 ? `Deshacer (${livePointCount})` : 'Deshacer'}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.addPointCircle,
                    liveIsSquare90 && { borderColor: COLORS.squareGreen },
                  ]}
                  onPress={handleDropLivePoint}
                  activeOpacity={0.8}
                >
                  <Ionicons name="add" size={38} color={COLORS.black} />
                </TouchableOpacity>

                <View style={{ alignItems: 'center', gap: 8 }}>
                  <TouchableOpacity
                    style={[styles.miniToggle, snapOrtho && styles.sideBtnActive]}
                    onPress={() => setSnapOrtho((v) => !v)}
                  >
                    <Text style={styles.miniToggleText}>
                      Imán 90°: {snapOrtho ? 'ON' : 'OFF'}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity style={styles.sendPlanBtn} onPress={handleSendLiveToPlan}>
                    <Ionicons name="map-outline" size={18} color={COLORS.black} />
                    <Text style={styles.sendPlanText}>Ver Plano</Text>
                  </TouchableOpacity>
                </View>
              </>
            ) : mode === 'laser' ? (
              <View style={styles.laserControlsRow}>
                <TouchableOpacity
                  style={styles.laserPrimaryBtn}
                  onPress={() => {
                    setBaseYawDeg(yawDeg);
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
                  }}
                >
                  <Ionicons name="locate-outline" size={20} color={COLORS.black} />
                  <Text style={styles.laserPrimaryText}>
                    {baseYawDeg === null ? 'Fijar Pared 1 (0°)' : 'Reiniciar Pared 1'}
                  </Text>
                </TouchableOpacity>

                {baseYawDeg !== null && (
                  <TouchableOpacity
                    style={styles.sideBtn}
                    onPress={() => setBaseYawDeg(null)}
                  >
                    <Ionicons name="close-outline" size={22} color={COLORS.white} />
                    <Text style={styles.sideBtnLabel}>Quitar</Text>
                  </TouchableOpacity>
                )}
              </View>
            ) : (
              <View style={{ flex: 1, alignItems: 'center' }}>
                <TouchableOpacity
                  style={styles.shutterBtn}
                  onPress={handleCapturePhoto}
                  activeOpacity={0.8}
                >
                  <Ionicons name="camera" size={32} color={COLORS.black} />
                </TouchableOpacity>
                <Text style={styles.sideBtnLabel}>Tomar foto para medir</Text>
              </View>
            )}
          </View>
        </View>
      )}

      {/* Modal: Calibrar profundidad al piso en 1 toque */}
      <Modal visible={depthCalVisible} transparent animationType="fade">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Calibrar profundidad de cámara</Text>
            <Text style={styles.modalSubtitle}>
              Apunta la mira a un punto en el piso a una distancia conocida frente a ti (ej. 1.00 m
              o 2.00 m) y toca Calibrar. Esto ajusta el sistema a tu altura exacta.
            </Text>

            <View style={styles.presetRow}>
              {[
                { label: '1.00 m', val: '1.00' },
                { label: '1.50 m', val: '1.50' },
                { label: '2.00 m', val: '2.00' },
                { label: '3.00 m', val: '3.00' },
              ].map((p) => (
                <TouchableOpacity
                  key={p.label}
                  style={[
                    styles.presetChip,
                    depthCalDistInput === p.val && styles.presetChipActive,
                  ]}
                  onPress={() => setDepthCalDistInput(p.val)}
                >
                  <Text style={styles.presetChipText}>{p.label}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <TextInput
              style={styles.modalInput}
              value={depthCalDistInput}
              onChangeText={setDepthCalDistInput}
              keyboardType="decimal-pad"
              placeholder="Distancia real al punto (m)"
              placeholderTextColor={COLORS.textMuted}
            />

            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setDepthCalVisible(false)}
              >
                <Text style={styles.modalCancelText}>Cancelar</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.modalOkBtn} onPress={handleConfirmDepthCal}>
                <Text style={styles.modalOkText}>Calibrar ahora</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Modal: Ajustar / Calibrar última medida */}
      <Modal visible={adjustModalVisible} transparent animationType="fade">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Ajustar medida exacta (opcional)</Text>
            <Text style={styles.modalSubtitle}>
              Si mediste este tramo con cinta métrica, escribe su medida real en metros. Esto
              corrige el tramo y calibra automáticamente la altura de tu cámara.
            </Text>
            <TextInput
              style={styles.modalInput}
              value={adjustMetersInput}
              onChangeText={setAdjustMetersInput}
              keyboardType="decimal-pad"
              placeholder="Ej: 3.50"
              placeholderTextColor={COLORS.textMuted}
            />
            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setAdjustModalVisible(false)}
              >
                <Text style={styles.modalCancelText}>Cancelar</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.modalOkBtn} onPress={handleConfirmAdjustSegment}>
                <Text style={styles.modalOkText}>Aplicar y Calibrar</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Modal de calibración para Foto + Puntos */}
      <Modal visible={calModalVisible} transparent animationType="fade">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>¿Cuánto mide esa referencia?</Text>
            <Text style={styles.modalSubtitle}>
              Elige un objeto común o escribe la medida exacta en metros:
            </Text>

            <View style={styles.presetRow}>
              {[
                { label: 'Hoja A4', val: '0.297' },
                { label: 'Regla 30cm', val: '0.30' },
                { label: 'Puerta 2m', val: '2.00' },
                { label: '1 metro', val: '1.00' },
              ].map((p) => (
                <TouchableOpacity
                  key={p.label}
                  style={[styles.presetChip, calMetersInput === p.val && styles.presetChipActive]}
                  onPress={() => setCalMetersInput(p.val)}
                >
                  <Text style={styles.presetChipText}>{p.label}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <TextInput
              style={styles.modalInput}
              value={calMetersInput}
              onChangeText={setCalMetersInput}
              keyboardType="decimal-pad"
              placeholder="Ej: 1.00"
              placeholderTextColor={COLORS.textMuted}
            />

            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => {
                  setCalPoints([]);
                  setCalModalVisible(false);
                }}
              >
                <Text style={styles.modalCancelText}>Cancelar</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.modalOkBtn} onPress={confirmCalibration}>
                <Text style={styles.modalOkText}>Calibrar</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.black },
  cameraContainer: { flex: 1 },
  photoStage: { flex: 1, backgroundColor: COLORS.black },
  centerContainer: {
    flex: 1,
    backgroundColor: COLORS.bg,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 28,
    gap: 14,
  },
  infoText: { color: COLORS.text, fontSize: 16 },
  permTitle: { color: COLORS.text, fontSize: 22, fontWeight: '700', textAlign: 'center' },
  permDesc: { color: COLORS.textMuted, fontSize: 15, textAlign: 'center', lineHeight: 22 },
  primaryBtn: {
    backgroundColor: COLORS.measureYellow,
    paddingHorizontal: 26,
    paddingVertical: 14,
    borderRadius: 14,
    marginTop: 8,
  },
  primaryBtnText: { color: COLORS.black, fontSize: 16, fontWeight: '700' },

  topOverlay: {
    position: 'absolute',
    top: 10,
    left: 12,
    right: 12,
    gap: 8,
  },
  modeSwitch: {
    flexDirection: 'row',
    backgroundColor: 'rgba(11, 17, 32, 0.84)',
    borderRadius: 20,
    padding: 4,
    alignSelf: 'center',
  },
  modePill: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 16,
  },
  modePillActive: {
    backgroundColor: COLORS.surfaceElevated,
  },
  modePillText: {
    color: COLORS.white,
    fontSize: 13,
    fontWeight: '700',
  },
  hudRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 6,
  },
  hudBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(11, 17, 32, 0.84)',
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
  },
  hudBadgeGreen: {
    backgroundColor: COLORS.squareGreen,
    borderColor: COLORS.squareGreen,
  },
  hudText: { color: COLORS.white, fontSize: 12, fontWeight: '700' },
  heightBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(11, 17, 32, 0.84)',
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 14,
  },
  heightStep: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: COLORS.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heightStepText: { color: COLORS.white, fontSize: 15, fontWeight: '700' },
  guideBanner: {
    backgroundColor: 'rgba(11, 17, 32, 0.8)',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  guideBannerText: {
    color: COLORS.white,
    fontSize: 12.5,
    textAlign: 'center',
    fontWeight: '500',
  },

  miniMapBox: {
    position: 'absolute',
    right: 12,
    top: 158,
    backgroundColor: 'rgba(11,17,32,0.85)',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    paddingBottom: 4,
  },
  miniMapLabel: {
    color: COLORS.textMuted,
    fontSize: 10,
    fontWeight: '700',
  },

  reticleWrapper: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  liveMeasurePill: {
    backgroundColor: COLORS.measureYellow,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 16,
    marginBottom: 14,
  },
  liveMeasureText: {
    color: COLORS.black,
    fontSize: 16,
    fontWeight: '800',
  },
  reticleRing: {
    width: 64,
    height: 64,
    borderRadius: 32,
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.9)',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.1)',
  },
  reticleDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: COLORS.measureYellow,
  },
  aimSubText: {
    marginTop: 10,
    color: COLORS.white,
    fontSize: 12,
    fontWeight: '600',
    backgroundColor: 'rgba(11,17,32,0.75)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
  },

  calibratePill: {
    position: 'absolute',
    bottom: 106,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(11,17,32,0.88)',
    borderWidth: 1,
    borderColor: COLORS.measureYellow,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 18,
  },
  calibratePillText: {
    color: COLORS.white,
    fontSize: 12.5,
    fontWeight: '700',
  },

  bottomControls: {
    position: 'absolute',
    bottom: 16,
    left: 16,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  laserControlsRow: {
    flex: 1,
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  laserPrimaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: COLORS.measureYellow,
    paddingVertical: 15,
    borderRadius: 16,
  },
  laserPrimaryText: {
    color: COLORS.black,
    fontSize: 15,
    fontWeight: '800',
  },
  sideBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(11,17,32,0.84)',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 14,
    minWidth: 74,
    gap: 3,
  },
  sideBtnActive: {
    borderWidth: 1,
    borderColor: COLORS.squareGreen,
  },
  sideBtnLabel: { color: COLORS.white, fontSize: 11, fontWeight: '600' },
  addPointCircle: {
    width: 74,
    height: 74,
    borderRadius: 37,
    backgroundColor: COLORS.white,
    borderWidth: 4,
    borderColor: COLORS.measureYellow,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.4,
    shadowRadius: 8,
    elevation: 6,
  },
  shutterBtn: {
    width: 74,
    height: 74,
    borderRadius: 37,
    backgroundColor: COLORS.measureYellow,
    borderWidth: 4,
    borderColor: COLORS.white,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
  },
  miniToggle: {
    backgroundColor: 'rgba(11,17,32,0.84)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
  },
  miniToggleText: { color: COLORS.white, fontSize: 11, fontWeight: '700' },
  sendPlanBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: COLORS.measureYellow,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 14,
  },
  sendPlanText: { color: COLORS.black, fontSize: 13, fontWeight: '800' },

  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.72)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    width: '100%',
    backgroundColor: COLORS.surface,
    borderRadius: 18,
    padding: 20,
    borderWidth: 1,
    borderColor: COLORS.border,
    gap: 12,
  },
  modalTitle: { color: COLORS.text, fontSize: 18, fontWeight: '700' },
  modalSubtitle: { color: COLORS.textMuted, fontSize: 13.5, lineHeight: 19 },
  presetRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  presetChip: {
    backgroundColor: COLORS.surfaceElevated,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  presetChipActive: { borderColor: COLORS.measureYellow },
  presetChipText: { color: COLORS.text, fontSize: 12, fontWeight: '600' },
  modalInput: {
    backgroundColor: COLORS.bg,
    color: COLORS.text,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 12,
    fontSize: 18,
    fontWeight: '700',
  },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 4 },
  modalCancelBtn: { paddingHorizontal: 16, paddingVertical: 10 },
  modalCancelText: { color: COLORS.textMuted, fontSize: 15, fontWeight: '600' },
  modalOkBtn: {
    backgroundColor: COLORS.measureYellow,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 10,
  },
  modalOkText: { color: COLORS.black, fontSize: 15, fontWeight: '700' },
});
