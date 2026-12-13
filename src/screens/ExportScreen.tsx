import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as Location from 'expo-location';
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
} from '../utils/geometry';
import { generateDXF, generateKML } from '../utils/exporters';

export function ExportScreen() {
  const {
    currentPlan,
    savedPlans,
    setGpsAnchor,
    loadPlan,
    deleteSavedPlan,
    createNewPlan,
  } = usePlan();

  const [latInput, setLatInput] = useState(
    String(currentPlan.gpsAnchor?.latitude ?? -34.603722)
  );
  const [lonInput, setLonInput] = useState(
    String(currentPlan.gpsAnchor?.longitude ?? -58.381592)
  );
  const [bearingInput, setBearingInput] = useState(
    String(currentPlan.gpsAnchor?.bearingDeg ?? 0)
  );
  // Al cambiar de plano, mostrar sus propias coordenadas y no las del plano anterior
  useEffect(() => {
    setLatInput(String(currentPlan.gpsAnchor?.latitude ?? -34.603722));
    setLonInput(String(currentPlan.gpsAnchor?.longitude ?? -58.381592));
    setBearingInput(String(currentPlan.gpsAnchor?.bearingDeg ?? 0));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentPlan.id]);

  const [locating, setLocating] = useState(false);
  const [exporting, setExporting] = useState<'dxf' | 'kml' | null>(null);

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

  const safeSlug = (name: string) =>
    name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'plano_escuadra';

  const handleUseCurrentGps = async () => {
    setLocating(true);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert(
          'Permiso de ubicación',
          'Activa el permiso de ubicación para ubicar el plano KML en tu posición actual, o escribe latitud/longitud manualmente.'
        );
        return;
      }
      const pos = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      });
      const lat = Number(pos.coords.latitude.toFixed(6));
      const lon = Number(pos.coords.longitude.toFixed(6));
      setLatInput(String(lat));
      setLonInput(String(lon));
      setGpsAnchor({
        latitude: lat,
        longitude: lon,
        bearingDeg: parseFloat(bearingInput.replace(',', '.')) || 0,
      });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    } catch {
      Alert.alert('GPS no disponible', 'No se pudo obtener tu ubicación. Intenta al aire libre.');
    } finally {
      setLocating(false);
    }
  };

  const shareTextFile = async (filename: string, content: string, mimeType: string, uti: string) => {
    const file = new File(Paths.cache, filename);
    file.write(content);
    const canShare = await Sharing.isAvailableAsync();
    if (!canShare) {
      Alert.alert('Archivo generado', `Guardado en: ${file.uri}`);
      return;
    }
    await Sharing.shareAsync(file.uri, {
      mimeType,
      UTI: uti,
      dialogTitle: `Compartir ${filename}`,
    });
  };

  const handleExportDXF = async () => {
    if (currentPlan.points.length < 2) {
      Alert.alert(
        'Plano vacío',
        'Primero mide o dibuja al menos 2 puntos en la pestaña Medir o Plano.'
      );
      return;
    }
    setExporting('dxf');
    try {
      const dxf = generateDXF(currentPlan);
      const filename = `${safeSlug(currentPlan.name)}.dxf`;
      await shareTextFile(filename, dxf, 'application/dxf', 'public.plain-text');
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    } catch (err) {
      Alert.alert('Error al exportar DXF', String(err));
    } finally {
      setExporting(null);
    }
  };

  const handleExportKML = async () => {
    if (currentPlan.points.length < 2) {
      Alert.alert(
        'Plano vacío',
        'Primero mide o dibuja al menos 2 puntos en la pestaña Medir o Plano.'
      );
      return;
    }
    const lat = parseFloat(latInput.replace(',', '.'));
    const lon = parseFloat(lonInput.replace(',', '.'));
    const bearing = parseFloat(bearingInput.replace(',', '.')) || 0;
    if (!(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) {
      Alert.alert('Coordenadas inválidas', 'Ingresa una latitud y longitud válidas para el KML.');
      return;
    }
    setGpsAnchor({ latitude: lat, longitude: lon, bearingDeg: bearing });
    setExporting('kml');
    try {
      const kml = generateKML(currentPlan, {
        latitude: lat,
        longitude: lon,
        bearingDeg: bearing,
      });
      const filename = `${safeSlug(currentPlan.name)}.kml`;
      await shareTextFile(
        filename,
        kml,
        'application/vnd.google-earth.kml+xml',
        'com.google.earth.kml'
      );
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    } catch (err) {
      Alert.alert('Error al exportar KML', String(err));
    } finally {
      setExporting(null);
    }
  };

  // Solo avisa si el plano activo tiene puntos que no están guardados
  const confirmDiscard = (action: () => void) => {
    const saved = savedPlans.find((p) => p.id === currentPlan.id);
    const unsaved =
      currentPlan.points.length > 0 &&
      JSON.stringify([saved?.points, saved?.closed]) !==
        JSON.stringify([currentPlan.points, currentPlan.closed]);
    if (!unsaved) {
      action();
      return;
    }
    Alert.alert('Plano sin guardar', `Se van a perder los cambios de "${currentPlan.name}".`, [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Continuar', style: 'destructive', onPress: action },
    ]);
  };

  const confirmDelete = (id: string, name: string) =>
    Alert.alert('Borrar plano', `¿Borrar "${name}"? No se puede deshacer.`, [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Borrar', style: 'destructive', onPress: () => deleteSavedPlan(id) },
    ]);

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Exportar Plano</Text>
      <Text style={styles.subtitle}>
        Comparte tu plano por WhatsApp, correo, AirDrop o Archivos en formato CAD o Google Earth.
      </Text>

      {/* Resumen del plano activo */}
      <View style={styles.card}>
        <View style={styles.rowBetween}>
          <Text style={styles.cardTitle}>{currentPlan.name}</Text>
          <TouchableOpacity onPress={() => confirmDiscard(createNewPlan)}>
            <Text style={styles.linkText}>+ Nuevo plano</Text>
          </TouchableOpacity>
        </View>
        <Text style={styles.metaText}>
          {currentPlan.points.length} puntos · Perímetro: {formatLength(perimeter, currentPlan.unit)}
          {currentPlan.closed ? ` · Área: ${area.toFixed(2)} m²` : ' (abierto)'}
        </Text>
      </View>

      {/* EXPORTAR CAD (.DXF) */}
      <View style={styles.card}>
        <View style={styles.cardHeaderIcon}>
          <Ionicons name="layers-outline" size={24} color={COLORS.measureYellow} />
          <View style={{ flex: 1 }}>
            <Text style={styles.cardTitle}>Exportar a CAD (.DXF)</Text>
            <Text style={styles.cardDesc}>
              Compatible con AutoCAD, LibreCAD, QCAD, SketchUp y Fusion 360. Incluye capas
              separadas: PAREDES, PUNTOS, COTAS y ESCUADRA (en metros).
            </Text>
          </View>
        </View>
        <TouchableOpacity
          style={styles.primaryBtn}
          onPress={handleExportDXF}
          disabled={exporting !== null}
        >
          {exporting === 'dxf' ? (
            <ActivityIndicator color={COLORS.black} />
          ) : (
            <>
              <Ionicons name="download-outline" size={20} color={COLORS.black} />
              <Text style={styles.primaryBtnText}>Exportar archivo .DXF</Text>
            </>
          )}
        </TouchableOpacity>
      </View>

      {/* EXPORTAR GOOGLE EARTH (.KML) */}
      <View style={styles.card}>
        <View style={styles.cardHeaderIcon}>
          <Ionicons name="earth-outline" size={24} color={COLORS.squareGreen} />
          <View style={{ flex: 1 }}>
            <Text style={styles.cardTitle}>Exportar a Google Earth (.KML)</Text>
            <Text style={styles.cardDesc}>
              Ubica tus medidas en el mapa real para abrirlas en Google Earth, Google My Maps o QGIS.
            </Text>
          </View>
        </View>

        <TouchableOpacity
          style={styles.gpsBtn}
          onPress={handleUseCurrentGps}
          disabled={locating}
        >
          {locating ? (
            <ActivityIndicator color={COLORS.accentBlue} size="small" />
          ) : (
            <Ionicons name="navigate-outline" size={18} color={COLORS.accentBlue} />
          )}
          <Text style={styles.gpsBtnText}>
            {locating ? 'Obteniendo GPS...' : 'Usar mi ubicación GPS actual'}
          </Text>
        </TouchableOpacity>

        <View style={styles.inputRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.inputLabel}>Latitud</Text>
            <TextInput
              style={styles.input}
              value={latInput}
              onChangeText={setLatInput}
              keyboardType="numbers-and-punctuation"
            />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.inputLabel}>Longitud</Text>
            <TextInput
              style={styles.input}
              value={lonInput}
              onChangeText={setLonInput}
              keyboardType="numbers-and-punctuation"
            />
          </View>
          <View style={{ width: 82 }}>
            <Text style={styles.inputLabel}>Norte (°)</Text>
            <TextInput
              style={styles.input}
              value={bearingInput}
              onChangeText={setBearingInput}
              keyboardType="numeric"
            />
          </View>
        </View>

        <TouchableOpacity
          style={[styles.primaryBtn, { backgroundColor: COLORS.squareGreen }]}
          onPress={handleExportKML}
          disabled={exporting !== null}
        >
          {exporting === 'kml' ? (
            <ActivityIndicator color={COLORS.black} />
          ) : (
            <>
              <Ionicons name="share-outline" size={20} color={COLORS.black} />
              <Text style={styles.primaryBtnText}>Exportar archivo .KML</Text>
            </>
          )}
        </TouchableOpacity>
      </View>

      {/* Tabla de medidas */}
      {segments.length > 0 && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Detalle de tramos y escuadras</Text>
          {segments.map((s) => (
            <View key={`row_${s.index}`} style={styles.tableRow}>
              <Text style={styles.tableCell}>
                {s.from.label || `P${s.index + 1}`} → {s.to.label || `P${s.index + 2}`}
              </Text>
              <Text style={styles.tableVal}>{formatLength(s.lengthM, currentPlan.unit)}</Text>
            </View>
          ))}
          {corners.map((c) => (
            <View key={`ang_${c.index}`} style={styles.tableRow}>
              <Text style={styles.tableCell}>Esquina {c.point.label || `P${c.index + 1}`}</Text>
              <Text
                style={[
                  styles.tableVal,
                  { color: c.isSquare ? COLORS.squareGreen : COLORS.warnAmber },
                ]}
              >
                {c.angleDeg.toFixed(1)}° {c.isSquare ? '✓ Escuadra' : ''}
              </Text>
            </View>
          ))}
        </View>
      )}

      {/* Planos guardados */}
      {savedPlans.length > 0 && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Planos guardados ({savedPlans.length})</Text>
          {savedPlans.map((p) => (
            <View key={p.id} style={styles.savedRow}>
              <TouchableOpacity style={{ flex: 1 }} onPress={() => confirmDiscard(() => loadPlan(p.id))}>
                <Text style={styles.savedName}>{p.name}</Text>
                <Text style={styles.savedMeta}>
                  {p.points.length} puntos · {p.closed ? 'Cerrado' : 'Abierto'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => confirmDelete(p.id, p.name)} style={{ padding: 6 }}>
                <Ionicons name="trash-outline" size={18} color={COLORS.dangerRed} />
              </TouchableOpacity>
            </View>
          ))}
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

  card: {
    backgroundColor: COLORS.surface,
    borderRadius: 16,
    padding: 15,
    borderWidth: 1,
    borderColor: COLORS.border,
    gap: 10,
  },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  cardHeaderIcon: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  cardTitle: { color: COLORS.text, fontSize: 16.5, fontWeight: '700' },
  cardDesc: { color: COLORS.textMuted, fontSize: 13, lineHeight: 19, marginTop: 2 },
  metaText: { color: COLORS.textMuted, fontSize: 13.5 },
  linkText: { color: COLORS.accentBlue, fontSize: 13.5, fontWeight: '700' },

  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: COLORS.measureYellow,
    paddingVertical: 13,
    borderRadius: 12,
  },
  primaryBtnText: { color: COLORS.black, fontSize: 15, fontWeight: '800' },

  gpsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.accentBlue,
    paddingVertical: 10,
    borderRadius: 12,
  },
  gpsBtnText: { color: COLORS.accentBlue, fontSize: 13.5, fontWeight: '700' },

  inputRow: { flexDirection: 'row', gap: 8 },
  inputLabel: { color: COLORS.textMuted, fontSize: 11.5, marginBottom: 4, fontWeight: '600' },
  input: {
    backgroundColor: COLORS.bg,
    color: COLORS.text,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13.5,
    fontWeight: '600',
  },

  tableRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  tableCell: { color: COLORS.text, fontSize: 13.5 },
  tableVal: { color: COLORS.measureYellow, fontSize: 13.5, fontWeight: '700' },

  savedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.bg,
    padding: 12,
    borderRadius: 12,
  },
  savedName: { color: COLORS.text, fontSize: 14.5, fontWeight: '700' },
  savedMeta: { color: COLORS.textMuted, fontSize: 12 },
});
