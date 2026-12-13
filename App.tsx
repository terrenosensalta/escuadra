import React, { useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { COLORS } from './src/theme';
import { PlanProvider } from './src/context/PlanContext';
import { CameraMeasureScreen } from './src/screens/CameraMeasureScreen';
import { SquareHelperScreen } from './src/screens/SquareHelperScreen';
import { FloorPlanScreen } from './src/screens/FloorPlanScreen';
import { ExportScreen } from './src/screens/ExportScreen';

type TabKey = 'camera' | 'square' | 'plan' | 'export';

const TABS: { key: TabKey; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { key: 'camera', label: 'Medir', icon: 'scan-outline' },
  { key: 'square', label: 'Escuadra', icon: 'compass-outline' },
  { key: 'plan', label: 'Plano', icon: 'map-outline' },
  { key: 'export', label: 'Exportar', icon: 'share-outline' },
];

function MainApp() {
  const [activeTab, setActiveTab] = useState<TabKey>('camera');

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <StatusBar style="light" />
      <View style={styles.screenArea}>
        {activeTab === 'camera' && (
          <CameraMeasureScreen onGoToPlan={() => setActiveTab('plan')} />
        )}
        {activeTab === 'square' && (
          <SquareHelperScreen onGoToPlan={() => setActiveTab('plan')} />
        )}
        {activeTab === 'plan' && (
          <FloorPlanScreen onGoToExport={() => setActiveTab('export')} />
        )}
        {activeTab === 'export' && <ExportScreen />}
      </View>

      <View style={styles.tabBar}>
        {TABS.map((tab) => {
          const active = activeTab === tab.key;
          return (
            <TouchableOpacity
              key={tab.key}
              style={styles.tabItem}
              onPress={() => setActiveTab(tab.key)}
              activeOpacity={0.75}
            >
              <Ionicons
                name={tab.icon}
                size={23}
                color={active ? COLORS.measureYellow : COLORS.textMuted}
              />
              <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>
                {tab.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </SafeAreaView>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <PlanProvider>
        <MainApp />
      </PlanProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  screenArea: {
    flex: 1,
  },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: COLORS.surface,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    paddingVertical: 8,
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  tabLabel: {
    color: COLORS.textMuted,
    fontSize: 11,
    fontWeight: '600',
  },
  tabLabelActive: {
    color: COLORS.measureYellow,
    fontWeight: '800',
  },
});
