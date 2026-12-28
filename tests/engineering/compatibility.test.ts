import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createKx01BaselineAssemblyGraph,
  createKx01ComponentRegistry,
} from '../../src/engineering/index';

describe('CompatibilityEngine', () => {
  it('flags bore mismatch on oversize 88 mm piston', () => {
    const registry = createKx01ComponentRegistry();
    const graph = createKx01BaselineAssemblyGraph(registry);
    const res = graph.validateInstall('engine.pistons', 'ENGINE_PISTON_OVERSIZE_88MM');
    assert.ok('status' in res);
    assert.equal(res.status, 'INCOMPATIBLE');
    assert.ok(res.issues.some((i) => i.code === 'PISTON_BORE_MISMATCH'));
  });

  it('flags wrist-pin mismatch on 23 mm pin piston', () => {
    const registry = createKx01ComponentRegistry();
    const graph = createKx01BaselineAssemblyGraph(registry);
    const res = graph.validateInstall('engine.pistons', 'ENGINE_PISTON_PIN_23MM');
    assert.ok('status' in res);
    assert.equal(res.status, 'INCOMPATIBLE');
    assert.ok(res.issues.some((i) => i.code === 'WRIST_PIN_MISMATCH'));
  });

  it('returns COMPATIBLE_WITH_WARNINGS for high-compression piston requiring 98 RON fuel', () => {
    const registry = createKx01ComponentRegistry();
    const graph = createKx01BaselineAssemblyGraph(registry);
    const res = graph.validateInstall('engine.pistons', 'ENGINE_PISTON_HIGH_COMPRESSION');
    assert.ok('status' in res);
    assert.equal(res.status, 'COMPATIBLE_WITH_WARNINGS');
    assert.ok(res.issues.some((i) => i.code === 'HIGH_OCTANE_REQUIRED'));
  });

  it('returns MISSING_REQUIREMENTS when installing turbo kit without upgraded radiator & injectors', () => {
    const registry = createKx01ComponentRegistry();
    const graph = createKx01BaselineAssemblyGraph(registry);
    const res = graph.validateInstall('engine.forced_induction', 'ENGINE_FI_TURBO_KIT_CONCEPT');
    assert.ok('status' in res);
    assert.equal(res.status, 'MISSING_REQUIREMENTS');
    assert.ok(res.issues.some((i) => i.code === 'INSUFFICIENT_COOLING'));
    assert.ok(res.issues.some((i) => i.code === 'MISSING_HIGH_FLOW_FUEL'));
  });

  it('rejects oversized V8 engine for bay dimensions, mounts, mass, and bellhousing', () => {
    const registry = createKx01ComponentRegistry();
    const graph = createKx01BaselineAssemblyGraph(registry);
    const res = graph.validateInstall('powertrain.engine', 'KEW_ENG_V8_4000_NA');
    assert.ok('status' in res);
    assert.equal(res.status, 'INCOMPATIBLE');
    const codes = new Set(res.issues.map((i) => i.code));
    assert.ok(codes.has('ENGINE_MOUNT_MISMATCH'));
    assert.ok(codes.has('ENGINE_BAY_OVERFLOW'));
    assert.ok(codes.has('ENGINE_MASS_EXCEEDED'));
    assert.ok(codes.has('BELLHOUSING_MISMATCH'));
  });

  it('warns when transmission torque margin is under 10%', () => {
    const registry = createKx01ComponentRegistry();
    const graph = createKx01BaselineAssemblyGraph(registry);
    const res = graph.validateInstall('powertrain.transmission', 'KX01_TRANS_6MT_LIGHT');
    assert.ok('status' in res);
    assert.equal(res.status, 'COMPATIBLE_WITH_WARNINGS');
    assert.ok(res.issues.some((i) => i.code === 'TRANSMISSION_TORQUE_MARGIN_LOW'));
  });

  it('rejects incompatible 4x100 wheel bolt pattern and insufficient brake clearance', () => {
    const registry = createKx01ComponentRegistry();
    const graph = createKx01BaselineAssemblyGraph(registry);
    const wheelRes = graph.validateInstall('wheels.rims', 'KX01_WHEEL_INCOMPAT_4X100');
    assert.ok('status' in wheelRes);
    assert.equal(wheelRes.status, 'INCOMPATIBLE');
    assert.ok(wheelRes.issues.some((i) => i.code === 'BOLT_PATTERN_MISMATCH'));

    const brakeRes = graph.validateInstall('chassis.brakes', 'KX01_BRAKE_TRACK_330MM');
    assert.ok('status' in brakeRes);
    assert.equal(brakeRes.status, 'INCOMPATIBLE');
    assert.ok(brakeRes.issues.some((i) => i.code === 'BRAKE_CLEARANCE_INSUFFICIENT'));
  });

  it('rejects mismatched 18-inch tyre on 17-inch wheel', () => {
    const registry = createKx01ComponentRegistry();
    const graph = createKx01BaselineAssemblyGraph(registry);
    const res = graph.validateInstall('wheels.tyres', 'KX01_TYRE_245_40_R18_TRACK');
    assert.ok('status' in res);
    assert.equal(res.status, 'INCOMPATIBLE');
    assert.ok(res.issues.some((i) => i.code === 'TYRE_DIAMETER_MISMATCH'));
  });
});
