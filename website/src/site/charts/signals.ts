export function demoSignal(x: number, phase: number): number {
  const t = x / 12;
  return Math.sin(t + phase * 0.8) * 0.65 + Math.sin(t * 0.33 + phase) * 0.32 + Math.cos(t * 1.8 + phase) * 0.08;
}

export function lineData(count: number, phase = 0, xStart = 0, xStep = 1): { x: Float64Array; y: Float32Array } {
  const x = new Float64Array(count);
  const y = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    x[i] = xStart + i * xStep;
    y[i] = demoSignal(i, phase);
  }
  return { x, y };
}
