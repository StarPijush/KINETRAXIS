import { specNumber, type MaterialSpec } from './units';

/**
 * Reference engineering materials for KINETRAXIS baseline component modeling.
 * Values are representative textbook/alloy-class nominal estimates marked as
 * FICTIONAL_DESIGN_SPEC unless representing general physical alloy families;
 * no specific proprietary vendor datasheets are cited.
 */
export const ENGINEERING_MATERIALS: Record<string, MaterialSpec> = {
  ALUMINUM_6061_T6: {
    id: 'ALUMINUM_6061_T6',
    name: '6061-T6 Wrought Aluminum Alloy (Nominal Class)',
    densityKgM3: specNumber(2700, 'kg/m³', 'FICTIONAL_DESIGN_SPEC', 'Nominal structural aluminum alloy class assumption', { min: 2650, max: 2750 }),
    yieldStrengthPa: specNumber(276_000_000, 'Pa', 'FICTIONAL_DESIGN_SPEC', 'Nominal structural aluminum alloy class assumption'),
    elasticModulusPa: specNumber(68_900_000_000, 'Pa', 'FICTIONAL_DESIGN_SPEC', 'Nominal aluminum elastic modulus class assumption'),
    thermalConductivityWmK: specNumber(167, 'W/(m·K)', 'FICTIONAL_DESIGN_SPEC', 'Nominal alloy thermal class assumption'),
    maxOperatingTempK: specNumber(450, 'K', 'FICTIONAL_DESIGN_SPEC', 'Design limit before significant temper loss'),
  },
  ALUMINUM_A356_CAST: {
    id: 'ALUMINUM_A356_CAST',
    name: 'A356 Cast Aluminum (Nominal Engine Block Class)',
    densityKgM3: specNumber(2680, 'kg/m³', 'FICTIONAL_DESIGN_SPEC', 'Nominal cast aluminum block/head alloy assumption', { min: 2600, max: 2750 }),
    yieldStrengthPa: specNumber(165_000_000, 'Pa', 'FICTIONAL_DESIGN_SPEC', 'Nominal cast aluminum yield assumption'),
    elasticModulusPa: specNumber(72_000_000_000, 'Pa', 'FICTIONAL_DESIGN_SPEC', 'Nominal cast aluminum stiffness assumption'),
    thermalConductivityWmK: specNumber(151, 'W/(m·K)', 'FICTIONAL_DESIGN_SPEC', 'Nominal cast aluminum thermal assumption'),
    maxOperatingTempK: specNumber(500, 'K', 'FICTIONAL_DESIGN_SPEC', 'Design limit for engine block/head casting'),
  },
  ALUMINUM_4032_FORGED: {
    id: 'ALUMINUM_4032_FORGED',
    name: 'Forged Piston Aluminum Alloy (Nominal Class)',
    densityKgM3: specNumber(2680, 'kg/m³', 'FICTIONAL_DESIGN_SPEC', 'Nominal forged piston alloy assumption'),
    yieldStrengthPa: specNumber(315_000_000, 'Pa', 'FICTIONAL_DESIGN_SPEC', 'Nominal forged piston alloy assumption'),
    elasticModulusPa: specNumber(79_000_000_000, 'Pa', 'FICTIONAL_DESIGN_SPEC', 'Nominal forged piston alloy assumption'),
    thermalConductivityWmK: specNumber(138, 'W/(m·K)', 'FICTIONAL_DESIGN_SPEC', 'Nominal forged piston alloy assumption'),
    maxOperatingTempK: specNumber(590, 'K', 'FICTIONAL_DESIGN_SPEC', 'Crown surface design ceiling'),
  },
  STEEL_4340_FORGED: {
    id: 'STEEL_4340_FORGED',
    name: 'Alloy Forged Steel (Nominal Crank/Rod Class)',
    densityKgM3: specNumber(7850, 'kg/m³', 'FICTIONAL_DESIGN_SPEC', 'Nominal alloy steel class assumption', { min: 7750, max: 7900 }),
    yieldStrengthPa: specNumber(860_000_000, 'Pa', 'FICTIONAL_DESIGN_SPEC', 'Nominal quenched/tempered forged steel assumption'),
    elasticModulusPa: specNumber(205_000_000_000, 'Pa', 'FICTIONAL_DESIGN_SPEC', 'Nominal steel elastic modulus assumption'),
    thermalConductivityWmK: specNumber(44.5, 'W/(m·K)', 'FICTIONAL_DESIGN_SPEC', 'Nominal alloy steel thermal assumption'),
    maxOperatingTempK: specNumber(700, 'K', 'FICTIONAL_DESIGN_SPEC', 'Design limit before tempering'),
  },
  CAST_IRON_GREY: {
    id: 'CAST_IRON_GREY',
    name: 'Grey Cast Iron (Nominal Liner/Rotor Class)',
    densityKgM3: specNumber(7200, 'kg/m³', 'FICTIONAL_DESIGN_SPEC', 'Nominal cast iron liner and brake rotor assumption'),
    yieldStrengthPa: specNumber(250_000_000, 'Pa', 'FICTIONAL_DESIGN_SPEC', 'Nominal grey iron strength assumption'),
    elasticModulusPa: specNumber(110_000_000_000, 'Pa', 'FICTIONAL_DESIGN_SPEC', 'Nominal grey iron stiffness assumption'),
    thermalConductivityWmK: specNumber(52, 'W/(m·K)', 'FICTIONAL_DESIGN_SPEC', 'Nominal grey iron thermal assumption'),
    maxOperatingTempK: specNumber(920, 'K', 'FICTIONAL_DESIGN_SPEC', 'High-temperature friction/combustion liner class'),
  },
  STEEL_MILD_STRUCTURAL: {
    id: 'STEEL_MILD_STRUCTURAL',
    name: 'Structural Carbon Steel (Nominal Class)',
    densityKgM3: specNumber(7850, 'kg/m³', 'FICTIONAL_DESIGN_SPEC', 'Nominal structural steel assumption'),
    yieldStrengthPa: specNumber(355_000_000, 'Pa', 'FICTIONAL_DESIGN_SPEC', 'Nominal structural steel yield assumption'),
    elasticModulusPa: specNumber(200_000_000_000, 'Pa', 'FICTIONAL_DESIGN_SPEC', 'Nominal steel stiffness assumption'),
    thermalConductivityWmK: specNumber(50, 'W/(m·K)', 'FICTIONAL_DESIGN_SPEC', 'Nominal steel thermal assumption'),
    maxOperatingTempK: specNumber(720, 'K', 'FICTIONAL_DESIGN_SPEC', 'General structural operating limit'),
  },
  RUBBER_COMPOUND_PERFORMANCE: {
    id: 'RUBBER_COMPOUND_PERFORMANCE',
    name: 'Automotive Tyre Elastomer (Nominal Placeholder)',
    densityKgM3: specNumber(1150, 'kg/m³', 'PLACEHOLDER', 'Placeholder composite tyre density'),
    yieldStrengthPa: specNumber(15_000_000, 'Pa', 'PLACEHOLDER', 'Placeholder elastomer tensile estimate'),
    elasticModulusPa: specNumber(8_000_000, 'Pa', 'PLACEHOLDER', 'Placeholder bulk elastomer estimate'),
    thermalConductivityWmK: specNumber(0.25, 'W/(m·K)', 'PLACEHOLDER', 'Placeholder rubber conductivity'),
    maxOperatingTempK: specNumber(400, 'K', 'PLACEHOLDER', 'Approximate thermal degradation limit'),
  },
  COMPOSITE_TRIM: {
    id: 'COMPOSITE_TRIM',
    name: 'Reinforced Polymer / Composite Trim (Nominal)',
    densityKgM3: specNumber(1450, 'kg/m³', 'PLACEHOLDER', 'Placeholder composite/interior trim density'),
    yieldStrengthPa: specNumber(85_000_000, 'Pa', 'PLACEHOLDER', 'Placeholder reinforced polymer strength'),
    elasticModulusPa: specNumber(12_000_000_000, 'Pa', 'PLACEHOLDER', 'Placeholder polymer modulus'),
    thermalConductivityWmK: specNumber(0.3, 'W/(m·K)', 'PLACEHOLDER', 'Placeholder thermal class'),
    maxOperatingTempK: specNumber(390, 'K', 'PLACEHOLDER', 'Approximate interior/trim limit'),
  },
};
