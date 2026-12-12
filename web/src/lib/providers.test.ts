import { describe, expect, it } from 'vitest';
import { describeUploadProviders } from './providers';

describe('describeUploadProviders', () => {
  it('treats a missing list as every bank (older apps never send one)', () => {
    expect(describeUploadProviders(undefined)).toEqual({ all: true, label: 'All banks' });
    expect(describeUploadProviders(null)).toEqual({ all: true, label: 'All banks' });
  });

  it('says so when nothing is selected', () => {
    expect(describeUploadProviders([])).toEqual({ all: false, label: 'None: nothing is sent' });
  });

  it('uses short names, and names unrecognised senders', () => {
    expect(describeUploadProviders(['cbe', 'telebirr', 'custom']).label).toBe('CBE, telebirr, Other senders');
  });

  it('keeps unknown keys readable and shortens long lists', () => {
    expect(describeUploadProviders(['newbank']).label).toBe('newbank');
    expect(describeUploadProviders(['cbe', 'telebirr', 'boa', 'dashenbank', 'awashbank', 'mpesa']).label).toBe(
      'CBE, telebirr, BoA, Dashen +2 more',
    );
  });
});
