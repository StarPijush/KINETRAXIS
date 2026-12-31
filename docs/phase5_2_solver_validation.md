# Phase 5.2 — XPBD Solver Formulation & Energy Validation

## 1. Solver Selection: Extended Position-Based Dynamics (XPBD)
At KINETRAXIS's fixed `120 Hz` tick (`dt = 1/120 s`), realistic automotive chassis axial stiffnesses (`~10^6–10^7 N/m`) make explicit Euler spring-damper integration numerically unstable without very small micro-steps. **XPBD** solves axial constraints with inverse-stiffness compliance $\tilde{\alpha}$ independently of timestep and iteration count, remaining unconditionally stable under large deformations and extreme valid stiffnesses.

## 2. Exact Equations (Per Substep $\Delta t_{\text{sub}} = \Delta t / N_{\text{sub}}$)
For each active intact beam connecting nodes $i$ and $j$ with rest length $L_0$, axial stiffness $k$, axial damping $c$, and inverse masses $w_i, w_j$:

- Direction & length: $d = x_j - x_i$, $L = \|d\|$, $n = d / L$ (skipped cleanly if $L < L_{\min}$).
- Constraint error: $C = L - L_0$ (gated for `tension_only` and `compression_only` modes).
- Compliance & damping parameters:
  $$\tilde{\alpha} = \frac{1}{k \Delta t_{\text{sub}}^2}\;\Big[\frac{\text{m}}{\text{N}\cdot\text{s}^2}\Big], \qquad \gamma = \frac{c}{k \Delta t_{\text{sub}}}\;\Big[\text{dimensionless}\Big]$$
- Multiplier update:
  $$\Delta \lambda = \frac{-C - \tilde{\alpha}\lambda - \gamma\big((d - d_{\text{prev}})\cdot n\big)}{(1 + \gamma)(w_i + w_j) + \tilde{\alpha}}$$
- Position projection (bounded per node by `maxCorrectionPerSolveM`):
  $$x_i \leftarrow x_i - w_i \Delta\lambda\, n, \qquad x_j \leftarrow x_j + w_j \Delta\lambda\, n$$
- Velocity derivation: $v_i = (x_i - x_{i,\text{prev}}) / \Delta t_{\text{sub}}$.

## 3. Strain, Stress Estimate & Failure Distinction
- **Geometric engineering strain:** $\varepsilon = (L - L_0) / L_0$ (dimensionless).
- **Hookean axial force estimate:** $F = k (L - L_0)$ (`+` tension, `-` compression).
- **1D rod stress estimate:** $\sigma = F / A$ (when cross-section area $A$ is specified). **This is a 1D axial approximation, NOT a validated 3D finite-element stress tensor.**
- **Yield/Break states:** Beams transition to `yield_tension` / `yield_compression` above `maxTensionN` / `maxCompressionN`, and optionally `broken` when `enableBeamBreaking` is true and $|\varepsilon| \ge \text{breakStrain}$.

## 4. Energy Accounting & Honest Limitations
- $E_k = \frac{1}{2}\sum_i m_i \|v_i\|^2$
- $E_p = \frac{1}{2}\sum_b k_b (L_b - L_{0,b})^2$ (mode-gated)
- $E_g = \sum_i m_i g (z_i - z_{i,\text{ref}})$
- $W_{\text{ext}} \mathrel{+}= \sum_i F_{\text{ext},i}\cdot\Delta x_i$ (plus impulse $\Delta E_k$)
- $E_{\text{damp}} \mathrel{+}= \sum_b c_b v_{\text{axial},b}^2 \Delta t_{\text{sub}}$ (estimate)

**Limitation:** XPBD constraint projection and discrete damping introduce small numerical dissipation; perfect energy conservation is **not** claimed. Automated tests assert that free oscillations never gain unexplained energy and damp monotonically with increasing `dampingNSM`.
