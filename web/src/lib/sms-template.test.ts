import { describe, expect, it } from 'vitest';
import { DEFAULT_SMS_TEMPLATE, renderSmsTemplate, SAMPLE_TEMPLATE_INPUT, smsSegments } from './sms-template';

describe('sms template preview (contract §8)', () => {
  it('renders the default template', () => {
    expect(renderSmsTemplate(DEFAULT_SMS_TEMPLATE, SAMPLE_TEMPLATE_INPUT)).toBe(
      '+1,500.00 ETB CBE from ABEBE KEBEDE. Ref FT24345ABCDE. Verified. Bal 23,500.75',
    );
  });

  it('collapses hidden fields cleanly and reports non-verified status', () => {
    const out = renderSmsTemplate(DEFAULT_SMS_TEMPLATE, {
      ...SAMPLE_TEMPLATE_INPUT,
      direction: 'DEBIT',
      counterparty: null,
      reference: null,
      balance: null,
      verificationStatus: 'NOT_FOUND',
    });
    expect(out).toBe('-1,500.00 ETB CBE. Ref -. Check: NOT_FOUND.');
  });

  it('omits verification text while pending', () => {
    const out = renderSmsTemplate('{amount}. {verification}{status}', { ...SAMPLE_TEMPLATE_INPUT, verificationStatus: 'PENDING' });
    expect(out).toBe('1,500.00. PENDING');
  });

  it('renders direction, fee, time (EAT) and shop', () => {
    const out = renderSmsTemplate('{direction} {fee} {time} {shop}', { ...SAMPLE_TEMPLATE_INPUT, fee: '15' });
    expect(out).toBe('IN 15.00 10/12 11:15 Bole Mini Market');
  });

  it('drops unknown placeholders', () => {
    expect(renderSmsTemplate('{amount} {nope} ETB', SAMPLE_TEMPLATE_INPUT)).toBe('1,500.00 ETB');
  });

  it('counts segments for GSM-7 and UCS-2', () => {
    expect(smsSegments('a'.repeat(160))).toEqual({ encoding: 'GSM-7', units: 160, segments: 1 });
    expect(smsSegments('a'.repeat(161)).segments).toBe(2);
    expect(smsSegments('ገንዘብ ደርሷል').encoding).toBe('UCS-2');
    expect(smsSegments('ሀ'.repeat(71)).segments).toBe(2);
  });
});
