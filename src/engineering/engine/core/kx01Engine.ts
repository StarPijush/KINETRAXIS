import { specNumber, mmToMetres } from '../../core/units';
import {
  calculateClearanceVolumeFromCR,
  calculateCylinderDisplacement,
} from '../../vehicle/calculations/engineCalculations';
import type { EngineAssemblyDefinition } from './types';

/**
 * Fictional baseline reference engine for the KX-01 Roadster:
 * KEW-2000-I4 (Kinetraxis Engineering Works, fictional)
 *
 * Naturally aspirated 2.0 L Inline-4, DOHC 16-valve, square bore/stroke (86 × 86 mm).
 * Geometric displacement, clearance volume, compression ratio, and redline piston speed
 * are mathematically consistent in SI units. Peak torque/power are fictional design targets
 * pending a real thermodynamic/combustion simulation model.
 */

const BORE_M = mmToMetres(86.0);
const STROKE_M = mmToMetres(86.0);
const CYLINDER_COUNT = 4;
const TARGET_CR = 11.0;
const SINGLE_CYL_SWEPT_M3 = calculateCylinderDisplacement(BORE_M, STROKE_M);
const CLEARANCE_VOL_PER_CYL_M3 = calculateClearanceVolumeFromCR(SINGLE_CYL_SWEPT_M3, TARGET_CR);

export const KX01_REFERENCE_ENGINE: EngineAssemblyDefinition = {
  id: 'KX01_ENG_I4_2000_NA',
  name: 'KEW-2000-I4 Naturally Aspirated (Fictional Baseline)',
  family: 'I4',
  kinematics: {
    family: 'I4',
    cylinderCount: specNumber(CYLINDER_COUNT, 'count', 'FICTIONAL_DESIGN_SPEC', 'KX-01 baseline inline-4 architecture'),
    boreM: specNumber(BORE_M, 'm', 'FICTIONAL_DESIGN_SPEC', 'KX-01 baseline square 86.0 mm bore', { min: 0.084, max: 0.088 }),
    strokeM: specNumber(STROKE_M, 'm', 'FICTIONAL_DESIGN_SPEC', 'KX-01 baseline square 86.0 mm stroke', { min: 0.082, max: 0.092 }),
    connectingRodLengthM: specNumber(mmToMetres(145.0), 'm', 'FICTIONAL_DESIGN_SPEC', 'Rod-to-stroke ratio ≈ 1.686 design assumption', { min: 0.135, max: 0.155 }),
    clearanceVolumePerCylM3: specNumber(
      CLEARANCE_VOL_PER_CYL_M3,
      'm³',
      'CALCULATED',
      'Derived from Vc = Vd_cyl / (CR - 1) for target 11.0:1 static compression ratio',
    ),
    firingOrder: [1, 3, 4, 2],
    idleRpm: specNumber(850, 'rpm', 'FICTIONAL_DESIGN_SPEC', 'Baseline idle speed target', { min: 650, max: 1100 }),
    redlineRpm: specNumber(7400, 'rpm', 'FICTIONAL_DESIGN_SPEC', 'Baseline mechanical redline target', { min: 6500, max: 8500 }),
    cycleRadians: Math.PI * 4, // 720 degrees 4-stroke cycle
    banks: [
      {
        id: 'bank_1',
        cylinderIndices: [1, 2, 3, 4],
        bankAngleRad: 0,
        offset: { x: 0, y: 0, z: 0 },
      },
    ],
  },
  nominalPeakTorqueNm: specNumber(215, 'N·m', 'FICTIONAL_DESIGN_SPEC', 'Target torque envelope (no combustion solver yet)', { min: 150, max: 280 }),
  nominalPeakTorqueRpm: specNumber(4800, 'rpm', 'FICTIONAL_DESIGN_SPEC', 'Target peak torque speed'),
  nominalPeakPowerW: specNumber(149_000, 'W', 'FICTIONAL_DESIGN_SPEC', 'Target ~149 kW (~200 hp) peak power envelope (no combustion solver yet)'),
  nominalPeakPowerRpm: specNumber(7000, 'rpm', 'FICTIONAL_DESIGN_SPEC', 'Target peak power speed'),
  subsystems: [
    { subsystem: 'block', slotId: 'engine.block', defaultComponentId: 'ENGINE_BLOCK_KEW2000_AL', required: true, description: 'Open-deck cast aluminum engine block' },
    { subsystem: 'cylinders', slotId: 'engine.cylinders', defaultComponentId: 'ENGINE_CYL_LINER_IRON_86', required: true, description: 'Cast iron cylinder liners (4x, 86.0 mm bore)' },
    { subsystem: 'pistons', slotId: 'engine.pistons', defaultComponentId: 'ENGINE_PISTON_STANDARD', required: true, description: 'Piston set (4x, 86.0 mm nominal bore)' },
    { subsystem: 'piston_rings', slotId: 'engine.piston_rings', defaultComponentId: 'ENGINE_RINGS_STD_86', required: true, description: 'Compression and oil control ring packs (4x)' },
    { subsystem: 'wrist_pins', slotId: 'engine.wrist_pins', defaultComponentId: 'ENGINE_WRIST_PIN_21MM', required: true, description: 'Floating steel wrist pins (21.0 mm OD)' },
    { subsystem: 'connecting_rods', slotId: 'engine.connecting_rods', defaultComponentId: 'ENGINE_CONROD_STANDARD', required: true, description: 'Connecting rods (145 mm C-to-C)' },
    { subsystem: 'crankshaft', slotId: 'engine.crankshaft', defaultComponentId: 'ENGINE_CRANK_KEW2000_86', required: true, description: 'Forged steel flat-plane I4 crankshaft (86 mm stroke)' },
    { subsystem: 'main_bearings', slotId: 'engine.main_bearings', defaultComponentId: 'ENGINE_MAIN_BEARINGS_STD', required: true, description: 'Five-journal hydrodynamic main bearing set' },
    { subsystem: 'cylinder_head', slotId: 'engine.cylinder_head', defaultComponentId: 'ENGINE_HEAD_DOHC_16V', required: true, description: 'Cast aluminum DOHC 16-valve pent-roof cylinder head' },
    { subsystem: 'intake_valves', slotId: 'engine.intake_valves', defaultComponentId: 'ENGINE_VALVE_INTAKE_STD', required: true, description: 'Intake valve set (8x)' },
    { subsystem: 'exhaust_valves', slotId: 'engine.exhaust_valves', defaultComponentId: 'ENGINE_VALVE_EXHAUST_STD', required: true, description: 'Exhaust valve set (8x)' },
    { subsystem: 'valve_springs', slotId: 'engine.valve_springs', defaultComponentId: 'ENGINE_VALVE_SPRINGS_STD', required: true, description: 'Valve spring and retainer set (16x)' },
    { subsystem: 'camshafts', slotId: 'engine.camshafts', defaultComponentId: 'ENGINE_CAM_STREET_DOHC', required: true, description: 'Dual overhead camshafts (intake + exhaust)' },
    { subsystem: 'timing_system', slotId: 'engine.timing_system', defaultComponentId: 'ENGINE_TIMING_CHAIN_STD', required: true, description: 'Roller timing chain, guides, and tensioner' },
    { subsystem: 'intake_manifold', slotId: 'engine.intake_manifold', defaultComponentId: 'ENGINE_INTAKE_MANIFOLD_NA', required: true, description: 'Composite tuned-runner intake manifold' },
    { subsystem: 'throttle_body', slotId: 'engine.throttle_body', defaultComponentId: 'ENGINE_THROTTLE_BODY_60MM', required: true, description: '60 mm electronic drive-by-wire throttle body' },
    { subsystem: 'fuel_injection', slotId: 'engine.fuel_injection', defaultComponentId: 'ENGINE_INJECTORS_STD_320', required: true, description: 'Sequential port fuel rail and 4x injectors' },
    { subsystem: 'ignition', slotId: 'engine.ignition', defaultComponentId: 'ENGINE_IGNITION_COP_STD', required: true, description: 'Coil-on-plug ignition pack and spark plugs' },
    { subsystem: 'cooling', slotId: 'engine.cooling', defaultComponentId: 'ENGINE_WATER_PUMP_STD', required: true, description: 'Mechanical water pump and thermostat housing' },
    { subsystem: 'lubrication', slotId: 'engine.lubrication', defaultComponentId: 'ENGINE_OIL_PUMP_WET_SUMP', required: true, description: 'Internal oil pump, pickup, filter, and wet sump pan' },
    { subsystem: 'exhaust', slotId: 'engine.exhaust', defaultComponentId: 'ENGINE_EXHAUST_HEADER_4_2_1', required: true, description: '4-2-1 tubular stainless exhaust manifold' },
    { subsystem: 'forced_induction', slotId: 'engine.forced_induction', defaultComponentId: 'ENGINE_FI_NONE_NA_PLATE', required: false, description: 'Optional forced induction mounting interface (NA baseline)' },
  ],
  pendingPhysicsModels: [
    'Dynamic combustion & cylinder pressure solver',
    'Valvetrain cam-profile lift & breathing model',
    'Thermal rejection to coolant & oil circuit',
    'Forced induction compressor/turbine map',
    'Mechanical wear, knock, and failure thresholds',
  ],
};
