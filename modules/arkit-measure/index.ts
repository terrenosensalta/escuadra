import React from 'react';
import { Platform, ViewProps } from 'react-native';
import { requireNativeViewManager, requireOptionalNativeModule } from 'expo-modules-core';

export interface ARKitMeasureUpdateEvent {
  nativeEvent: {
    surfaceFound: boolean;
    liveDistanceM?: number;
    angleDeg?: number;
    isSquare90: boolean;
    hasLiDAR: boolean;
    pointCount: number;
  };
}

export interface ARKitPointsChangedEvent {
  nativeEvent: {
    points: { x: number; y: number; label: string }[];
  };
}

export interface ARKitMeasureViewProps extends ViewProps {
  snapOrtho?: boolean;
  showLaserSquare?: boolean;
  unit?: 'm' | 'cm';
  onMeasureUpdate?: (event: ARKitMeasureUpdateEvent) => void;
  onPointsChanged?: (event: ARKitPointsChangedEvent) => void;
}

export interface ARKitMeasureViewRef {
  addPoint: () => Promise<{ ok: boolean; count?: number; reason?: string }>;
  undoLastPoint: () => Promise<void>;
  clearPoints: () => Promise<void>;
  getPoints2D: () => Promise<{ x: number; y: number; label: string }[]>;
}

const nativeModule =
  Platform.OS === 'ios' ? requireOptionalNativeModule('ARKitMeasure') : null;

let NativeARKitMeasureView: React.ComponentType<
  ARKitMeasureViewProps & { ref?: React.Ref<ARKitMeasureViewRef> }
> | null = null;

if (nativeModule) {
  try {
    NativeARKitMeasureView = requireNativeViewManager('ARKitMeasure');
  } catch {
    NativeARKitMeasureView = null;
  }
}

/** True cuando la app corre en un Build nativo iOS (.ipa) con ARKit + LiDAR compilado */
export const isNativeARKitAvailable = NativeARKitMeasureView !== null;

export const ARKitMeasureNativeView = NativeARKitMeasureView;
