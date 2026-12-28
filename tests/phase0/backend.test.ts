import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyWebGLBackend,
  resolveBackendPlan,
} from '../../src/rendering/BackendManager.ts';

describe('Rendering Backend Selection & Classification', () => {
  it('classifies WebGL2, WebGL1, and invalid versions accurately (WebGL1 never reported as WebGL2)', () => {
    assert.equal(classifyWebGLBackend(2), 'WebGL2');
    assert.equal(classifyWebGLBackend(2.0), 'WebGL2');
    assert.equal(classifyWebGLBackend(1), 'WebGL1');
    assert.equal(classifyWebGLBackend(1.0), 'WebGL1');
    assert.equal(classifyWebGLBackend(0), 'Unavailable');
    assert.equal(classifyWebGLBackend(Number.NaN), 'Unavailable');
  });

  it('prefers WebGPU first in auto and webgpu modes when available', () => {
    const autoPlan = resolveBackendPlan('auto', {
      webgpu: true,
      webgl2: true,
      webgl1: true,
    });
    assert.equal(autoPlan.expectedBackend, 'WebGPU');
    assert.deepEqual(autoPlan.attemptOrder, ['WebGPU', 'WebGL2', 'WebGL1']);
    assert.equal(autoPlan.willFallback, false);
    assert.equal(autoPlan.reason, null);

    const gpuPlan = resolveBackendPlan('webgpu', {
      webgpu: true,
      webgl2: true,
      webgl1: false,
    });
    assert.equal(gpuPlan.expectedBackend, 'WebGPU');
    assert.equal(gpuPlan.willFallback, false);
  });

  it('falls back to WebGL2 with explicit reason when WebGPU is requested but unavailable', () => {
    const plan = resolveBackendPlan('webgpu', {
      webgpu: false,
      webgl2: true,
      webgl1: true,
    });
    assert.equal(plan.expectedBackend, 'WebGL2');
    assert.equal(plan.willFallback, true);
    assert.ok(plan.reason?.includes('WebGPU'));
    assert.ok(plan.reason?.includes('WebGL2'));
  });

  it('falls back to WebGL1 truthfully when WebGL2 is unavailable', () => {
    const plan = resolveBackendPlan('webgl2', {
      webgpu: false,
      webgl2: false,
      webgl1: true,
    });
    assert.equal(plan.expectedBackend, 'WebGL1');
    assert.deepEqual(plan.attemptOrder, ['WebGL1']);
    assert.ok(plan.reason?.includes('WebGL1'));
  });

  it('respects explicit webgl2 preference even when WebGPU is supported', () => {
    const plan = resolveBackendPlan('webgl2', {
      webgpu: true,
      webgl2: true,
      webgl1: true,
    });
    assert.equal(plan.expectedBackend, 'WebGL2');
    assert.deepEqual(plan.attemptOrder, ['WebGL2', 'WebGL1']);
    assert.equal(plan.willFallback, false);
  });

  it('reports Unavailable when no backend is supported', () => {
    const plan = resolveBackendPlan('auto', {
      webgpu: false,
      webgl2: false,
      webgl1: false,
    });
    assert.equal(plan.expectedBackend, 'Unavailable');
    assert.deepEqual(plan.attemptOrder, []);
    assert.ok(plan.reason !== null);
  });
});
