export interface AssemblyGroupSpec {
  id: string;
  label: string;
  slots: string[];
  rotaryLabel?: string;
}

/**
 * 13 structured engine assembly groups for the Engine Workshop Assembly Explorer.
 * Every slot maps directly to KINETRAXIS's centralized ComponentRegistry and EngineSceneAdapter.
 */
export const ASSEMBLY_GROUPS: AssemblyGroupSpec[] = [
  { id: 'block', label: 'Engine Block', slots: ['engine.block', 'engine.cylinders'] },
  {
    id: 'crankshaft',
    label: 'Crankshaft Assembly',
    rotaryLabel: 'Eccentric Shaft Assembly',
    slots: ['engine.crankshaft', 'engine.main_bearings'],
  },
  {
    id: 'pistons',
    label: 'Piston Assemblies',
    rotaryLabel: 'Rotor Assemblies',
    slots: ['engine.pistons', 'engine.piston_rings', 'engine.wrist_pins'],
  },
  { id: 'rods', label: 'Connecting Rods', slots: ['engine.connecting_rods'] },
  { id: 'head', label: 'Cylinder Head', slots: ['engine.cylinder_head'] },
  {
    id: 'valvetrain',
    label: 'Valvetrain',
    slots: [
      'engine.camshafts',
      'engine.intake_valves',
      'engine.exhaust_valves',
      'engine.valve_springs',
      'engine.timing_system',
    ],
  },
  { id: 'intake', label: 'Intake', slots: ['engine.intake_manifold', 'engine.throttle_body'] },
  { id: 'fuel', label: 'Fuel System', slots: ['engine.fuel_injection'] },
  { id: 'ignition', label: 'Ignition', slots: ['engine.ignition'] },
  { id: 'cooling', label: 'Cooling', slots: ['engine.cooling'] },
  { id: 'lubrication', label: 'Lubrication', slots: ['engine.lubrication'] },
  { id: 'exhaust', label: 'Exhaust', slots: ['engine.exhaust'] },
  { id: 'induction', label: 'Forced Induction', slots: ['engine.forced_induction'] },
];

export const SLOT_LABELS: Record<string, string> = {
  'engine.block': 'Engine Block',
  'engine.cylinders': 'Cylinder Liners',
  'engine.pistons': 'Piston Assembly',
  'engine.piston_rings': 'Piston Rings',
  'engine.wrist_pins': 'Wrist Pins',
  'engine.connecting_rods': 'Connecting Rods',
  'engine.crankshaft': 'Crankshaft',
  'engine.main_bearings': 'Main Bearings',
  'engine.cylinder_head': 'Cylinder Head',
  'engine.intake_valves': 'Intake Valves',
  'engine.exhaust_valves': 'Exhaust Valves',
  'engine.valve_springs': 'Valve Springs',
  'engine.camshafts': 'Camshafts',
  'engine.timing_system': 'Timing System',
  'engine.intake_manifold': 'Intake Manifold',
  'engine.throttle_body': 'Throttle Body',
  'engine.fuel_injection': 'Fuel Injection',
  'engine.ignition': 'Ignition System',
  'engine.cooling': 'Cooling Pump',
  'engine.lubrication': 'Lubrication & Sump',
  'engine.exhaust': 'Exhaust Header',
  'engine.forced_induction': 'Forced Induction',
};

export const SLOT_COMPONENT_TYPE: Record<string, string> = {
  'engine.block': 'engine_block',
  'engine.cylinders': 'cylinder_liners',
  'engine.pistons': 'piston',
  'engine.piston_rings': 'piston_rings',
  'engine.wrist_pins': 'wrist_pin',
  'engine.connecting_rods': 'connecting_rod',
  'engine.crankshaft': 'crankshaft',
  'engine.main_bearings': 'main_bearings',
  'engine.cylinder_head': 'cylinder_head',
  'engine.intake_valves': 'intake_valves',
  'engine.exhaust_valves': 'exhaust_valves',
  'engine.valve_springs': 'valve_springs',
  'engine.camshafts': 'camshafts',
  'engine.timing_system': 'timing_system',
  'engine.intake_manifold': 'intake_manifold',
  'engine.throttle_body': 'throttle_body',
  'engine.fuel_injection': 'fuel_injection',
  'engine.ignition': 'ignition',
  'engine.cooling': 'cooling',
  'engine.lubrication': 'lubrication',
  'engine.exhaust': 'exhaust',
  'engine.forced_induction': 'forced_induction',
};

/** Real mechanical adjacency map used for Inspector relationships and 3D connected highlighting. */
export const CONNECTED_SLOTS: Record<string, string[]> = {
  'engine.block': ['engine.cylinders', 'engine.main_bearings', 'engine.cylinder_head', 'engine.lubrication', 'engine.cooling'],
  'engine.cylinders': ['engine.block', 'engine.pistons', 'engine.piston_rings'],
  'engine.pistons': ['engine.cylinders', 'engine.piston_rings', 'engine.wrist_pins', 'engine.connecting_rods'],
  'engine.piston_rings': ['engine.pistons', 'engine.cylinders'],
  'engine.wrist_pins': ['engine.pistons', 'engine.connecting_rods'],
  'engine.connecting_rods': ['engine.wrist_pins', 'engine.crankshaft'],
  'engine.crankshaft': ['engine.connecting_rods', 'engine.main_bearings', 'engine.timing_system'],
  'engine.main_bearings': ['engine.block', 'engine.crankshaft'],
  'engine.cylinder_head': ['engine.block', 'engine.camshafts', 'engine.intake_valves', 'engine.exhaust_valves', 'engine.ignition', 'engine.intake_manifold', 'engine.exhaust'],
  'engine.intake_valves': ['engine.cylinder_head', 'engine.valve_springs', 'engine.camshafts'],
  'engine.exhaust_valves': ['engine.cylinder_head', 'engine.valve_springs', 'engine.camshafts'],
  'engine.valve_springs': ['engine.intake_valves', 'engine.exhaust_valves', 'engine.cylinder_head'],
  'engine.camshafts': ['engine.cylinder_head', 'engine.timing_system', 'engine.intake_valves', 'engine.exhaust_valves'],
  'engine.timing_system': ['engine.crankshaft', 'engine.camshafts'],
  'engine.intake_manifold': ['engine.cylinder_head', 'engine.throttle_body', 'engine.fuel_injection'],
  'engine.throttle_body': ['engine.intake_manifold', 'engine.forced_induction'],
  'engine.fuel_injection': ['engine.intake_manifold', 'engine.cylinder_head'],
  'engine.ignition': ['engine.cylinder_head'],
  'engine.cooling': ['engine.block', 'engine.cylinder_head'],
  'engine.lubrication': ['engine.block', 'engine.crankshaft'],
  'engine.exhaust': ['engine.cylinder_head', 'engine.forced_induction'],
  'engine.forced_induction': ['engine.exhaust', 'engine.throttle_body'],
};

export function getSlotDisplayLabel(slotId: string, isRotary: boolean): string {
  if (isRotary && slotId === 'engine.pistons') return 'Triangular Rotors';
  if (isRotary && slotId === 'engine.crankshaft') return 'Eccentric Shaft';
  return SLOT_LABELS[slotId] ?? slotId;
}
