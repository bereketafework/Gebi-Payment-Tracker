import { describe, expect, it } from 'vitest';
import { formatBytes } from './bytes';

describe('formatBytes', () => {
  it('shows a dash when the size is unknown or invalid', () => {
    expect(formatBytes(null)).toBe('—');
    expect(formatBytes(undefined)).toBe('—');
    expect(formatBytes(0)).toBe('—');
    expect(formatBytes(-5)).toBe('—');
    expect(formatBytes(Number.NaN)).toBe('—');
  });

  it('uses KB below one megabyte, never rounding down to 0 KB', () => {
    expect(formatBytes(100)).toBe('1 KB');
    expect(formatBytes(512 * 1024)).toBe('512 KB');
  });

  it('uses MB with one decimal from one megabyte up', () => {
    expect(formatBytes(1024 * 1024)).toBe('1.0 MB');
    expect(formatBytes(23_456_789)).toBe('22.4 MB');
  });
});
