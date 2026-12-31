import { BEAM_STATE_CODE, type StructuralGraph } from './StructuralGraph';
import type { TopologyValidationResult } from './StructuralTypes';

/**
 * Deterministic BFS connected-component detection, group inspection, and
 * topology integrity checks for a `StructuralGraph`.
 * Broken beams are excluded from active connectivity.
 */
export function findConnectedComponents(
  graph: StructuralGraph,
  includeBrokenBeams = false,
): string[][] {
  const visited = new Uint8Array(graph.nodeCount);
  const components: string[][] = [];

  for (let start = 0; start < graph.nodeCount; start += 1) {
    if (visited[start]) continue;
    const comp: string[] = [];
    const queue: number[] = [start];
    visited[start] = 1;

    let head = 0;
    while (head < queue.length) {
      const u = queue[head];
      head += 1;
      comp.push(graph.nodeSpecs[u].id);

      const incident = graph.nodeToBeams[u];
      for (let i = 0; i < incident.length; i += 1) {
        const bIdx = incident[i];
        if (!includeBrokenBeams && graph.beamState[bIdx] === BEAM_STATE_CODE.broken) {
          continue;
        }
        const a = graph.beamNodeA[bIdx];
        const b = graph.beamNodeB[bIdx];
        const v = a === u ? b : a;
        if (!visited[v]) {
          visited[v] = 1;
          queue.push(v);
        }
      }
    }

    comp.sort();
    components.push(comp);
  }

  components.sort((c1, c2) => (c1[0] < c2[0] ? -1 : c1[0] > c2[0] ? 1 : 0));
  return components;
}

export function validateStructuralTopology(
  graph: StructuralGraph,
): TopologyValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const groups = new Set<string>();
  const isolatedNodeIds: string[] = [];

  if (graph.nodeCount === 0) {
    errors.push('StructuralGraph contains zero nodes.');
  }

  for (let i = 0; i < graph.nodeCount; i += 1) {
    const n = graph.nodeSpecs[i];
    groups.add(n.groupId);
    if (graph.nodeToBeams[i].length === 0) {
      isolatedNodeIds.push(n.id);
      warnings.push(`Node '${n.id}' has zero attached beams (isolated).`);
    }
  }

  for (let i = 0; i < graph.beamCount; i += 1) {
    const a = graph.beamNodeA[i];
    const b = graph.beamNodeB[i];
    if (a < 0 || a >= graph.nodeCount || b < 0 || b >= graph.nodeCount) {
      errors.push(`Beam '${graph.beamSpecs[i].id}' has invalid endpoint index.`);
    }
    if (a === b) {
      errors.push(`Beam '${graph.beamSpecs[i].id}' connects a node to itself.`);
    }
    if (!Number.isFinite(graph.beamRestLen[i]) || graph.beamRestLen[i] <= 0) {
      errors.push(`Beam '${graph.beamSpecs[i].id}' has invalid rest length ${graph.beamRestLen[i]}.`);
    }
  }

  const connectedComponents = findConnectedComponents(graph, false);
  if (connectedComponents.length > 1) {
    warnings.push(
      `Graph has ${connectedComponents.length} disconnected active components.`,
    );
  }

  // Detect duplicate unordered beam pairs (informational warning only — parallel beams can be valid)
  const pairCounts = new Map<string, number>();
  for (let i = 0; i < graph.beamCount; i += 1) {
    const a = graph.beamNodeA[i];
    const b = graph.beamNodeB[i];
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    pairCounts.set(key, (pairCounts.get(key) ?? 0) + 1);
  }
  let duplicatePairs = 0;
  for (const count of pairCounts.values()) {
    if (count > 1) duplicatePairs += 1;
  }
  if (duplicatePairs > 0) {
    warnings.push(`${duplicatePairs} node pair(s) share parallel/redundant beams.`);
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    connectedComponents,
    isolatedNodeIds,
    groups: Array.from(groups).sort(),
  };
}
