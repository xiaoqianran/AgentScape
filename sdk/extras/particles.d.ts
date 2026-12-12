import type { BatchedRenderer, ParticleSystem, ParticleSystemParameters } from 'three.quarks';
export { ConstantValue, ConstantColor, Vector4 } from 'three.quarks';
export declare function createParticleLayer(): {
  object: BatchedRenderer; add(options: ParticleSystemParameters): ParticleSystem;
  update(seconds:number): void; dispose(): void;
};
