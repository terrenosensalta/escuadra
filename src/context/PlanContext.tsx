import React, { createContext, useContext, useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { FloorPlan, GpsAnchor, LengthUnit, PlanPoint } from '../types/plan';
import { autoSquarePlan, makeId, round3 } from '../utils/geometry';

const STORAGE_KEY_PLANS = '@escuadra_pro_saved_plans_v1';
const STORAGE_KEY_CURRENT = '@escuadra_pro_current_plan_v1';

function createEmptyPlan(name = 'Mi Plano 1'): FloorPlan {
  const now = new Date().toISOString();
  return {
    id: makeId('plan'),
    name,
    createdAt: now,
    updatedAt: now,
    points: [],
    closed: false,
    unit: 'm',
    gpsAnchor: {
      latitude: -34.603722,
      longitude: -58.381592,
      bearingDeg: 0,
    },
  };
}

interface PlanContextValue {
  currentPlan: FloorPlan;
  savedPlans: FloorPlan[];
  setPlanName: (name: string) => void;
  setUnit: (unit: LengthUnit) => void;
  addPoint: (x: number, y: number, label?: string) => void;
  setPoints: (points: PlanPoint[], closed?: boolean) => void;
  undoLastPoint: () => void;
  clearPoints: () => void;
  toggleClosed: () => void;
  applyAutoSquare: () => void;
  setGpsAnchor: (anchor: GpsAnchor) => void;
  saveCurrentPlan: () => Promise<void>;
  loadPlan: (planId: string) => void;
  deleteSavedPlan: (planId: string) => Promise<void>;
  createNewPlan: () => void;
}

const PlanContext = createContext<PlanContextValue | null>(null);

export function PlanProvider({ children }: { children: React.ReactNode }) {
  const [currentPlan, setCurrentPlan] = useState<FloorPlan>(() => createEmptyPlan());
  const [savedPlans, setSavedPlans] = useState<FloorPlan[]>([]);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const [rawCurrent, rawSaved] = await Promise.all([
          AsyncStorage.getItem(STORAGE_KEY_CURRENT),
          AsyncStorage.getItem(STORAGE_KEY_PLANS),
        ]);
        if (rawCurrent) {
          setCurrentPlan(JSON.parse(rawCurrent));
        }
        if (rawSaved) {
          setSavedPlans(JSON.parse(rawSaved));
        }
      } catch {
        // Ignorar errores de lectura inicial
      } finally {
        setHydrated(true);
      }
    })();
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    AsyncStorage.setItem(STORAGE_KEY_CURRENT, JSON.stringify(currentPlan)).catch(() => {});
  }, [currentPlan, hydrated]);

  const touch = (updater: (prev: FloorPlan) => FloorPlan) => {
    setCurrentPlan((prev) => ({
      ...updater(prev),
      updatedAt: new Date().toISOString(),
    }));
  };

  const setPlanName = (name: string) => touch((p) => ({ ...p, name }));
  const setUnit = (unit: LengthUnit) => touch((p) => ({ ...p, unit }));

  const addPoint = (x: number, y: number, label?: string) => {
    touch((p) => {
      const idx = p.points.length + 1;
      return {
        ...p,
        points: [
          ...p.points,
          { id: makeId('pt'), x: round3(x), y: round3(y), label: label || `P${idx}` },
        ],
      };
    });
  };

  const setPoints = (points: PlanPoint[], closed?: boolean) => {
    touch((p) => ({
      ...p,
      points: points.map((pt, i) => ({
        ...pt,
        id: pt.id || makeId('pt'),
        label: pt.label || `P${i + 1}`,
      })),
      closed: closed !== undefined ? closed : p.closed,
    }));
  };

  const undoLastPoint = () => {
    touch((p) => {
      const next = p.points.slice(0, -1);
      return {
        ...p,
        points: next,
        closed: next.length < 3 ? false : p.closed,
      };
    });
  };

  const clearPoints = () => {
    touch((p) => ({ ...p, points: [], closed: false }));
  };

  const toggleClosed = () => {
    touch((p) => ({
      ...p,
      closed: p.points.length >= 3 ? !p.closed : false,
    }));
  };

  const applyAutoSquare = () => {
    touch((p) => ({
      ...p,
      points: autoSquarePlan(p.points, 18),
    }));
  };

  const setGpsAnchor = (gpsAnchor: GpsAnchor) => {
    touch((p) => ({ ...p, gpsAnchor }));
  };

  const saveCurrentPlan = async () => {
    const updated: FloorPlan = {
      ...currentPlan,
      updatedAt: new Date().toISOString(),
    };
    const nextList = [updated, ...savedPlans.filter((p) => p.id !== updated.id)];
    setSavedPlans(nextList);
    await AsyncStorage.setItem(STORAGE_KEY_PLANS, JSON.stringify(nextList));
  };

  const loadPlan = (planId: string) => {
    const found = savedPlans.find((p) => p.id === planId);
    if (found) {
      setCurrentPlan(found);
    }
  };

  const deleteSavedPlan = async (planId: string) => {
    const nextList = savedPlans.filter((p) => p.id !== planId);
    setSavedPlans(nextList);
    await AsyncStorage.setItem(STORAGE_KEY_PLANS, JSON.stringify(nextList));
  };

  const createNewPlan = () => {
    const nextNum = savedPlans.length + 1;
    setCurrentPlan(createEmptyPlan(`Mi Plano ${nextNum}`));
  };

  return (
    <PlanContext.Provider
      value={{
        currentPlan,
        savedPlans,
        setPlanName,
        setUnit,
        addPoint,
        setPoints,
        undoLastPoint,
        clearPoints,
        toggleClosed,
        applyAutoSquare,
        setGpsAnchor,
        saveCurrentPlan,
        loadPlan,
        deleteSavedPlan,
        createNewPlan,
      }}
    >
      {children}
    </PlanContext.Provider>
  );
}

export function usePlan(): PlanContextValue {
  const ctx = useContext(PlanContext);
  if (!ctx) throw new Error('usePlan debe usarse dentro de PlanProvider');
  return ctx;
}
