export type SchumannAvailability = 'available' | 'partial' | 'unavailable';

// The station plots the band from 0 to 40 Hz.
// A numeric string, zero, NaN or infinity is not a measured frequency.
export function isSchumannFrequency(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 40;
}

export function getSchumannAvailability(values: unknown[]): SchumannAvailability {
  const count = values.filter(isSchumannFrequency).length;
  return count === 0 ? 'unavailable' : count === values.length ? 'available' : 'partial';
}
