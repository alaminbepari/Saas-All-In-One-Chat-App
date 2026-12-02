import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isSafeExternalCheckoutUrl,
  verifySslCommerzValidationPayload,
} from '../../shared/billingLogic';
import { parseBase64DataUrl, parseByteRangeHeader } from '../../server/mediaUtils';
import { parseStoredTheme, resolveInitialTheme } from './themeUtils';
import { shouldAutoScrollOnStreamUpdate } from './viewportUtils';

test('verifySslCommerzValidationPayload accepts exact valid BDT payment', () => {
  const res = verifySslCommerzValidationPayload({
    payload: {
      status: 'VALID',
      tran_id: 'pay-123',
      amount: '1200.00',
      currency: 'BDT',
    },
    expectedTranId: 'pay-123',
    expectedAmountBdt: 1200,
    expectedAmountUsd: 10,
  });
  assert.equal(res.valid, true);
});

test('verifySslCommerzValidationPayload rejects mismatched tran_id or underpayment', () => {
  const wrongTran = verifySslCommerzValidationPayload({
    payload: {
      status: 'VALID',
      tran_id: 'pay-other',
      amount: '1200',
      currency: 'BDT',
    },
    expectedTranId: 'pay-123',
    expectedAmountBdt: 1200,
    expectedAmountUsd: 10,
  });
  assert.equal(wrongTran.valid, false);

  const underpaid = verifySslCommerzValidationPayload({
    payload: {
      status: 'VALIDATED',
      tran_id: 'pay-123',
      amount: '100',
      currency: 'BDT',
    },
    expectedTranId: 'pay-123',
    expectedAmountBdt: 1200,
    expectedAmountUsd: 10,
  });
  assert.equal(underpaid.valid, false);

  const failedStatus = verifySslCommerzValidationPayload({
    payload: {
      status: 'FAILED',
      tran_id: 'pay-123',
      amount: '1200',
      currency: 'BDT',
    },
    expectedTranId: 'pay-123',
    expectedAmountBdt: 1200,
    expectedAmountUsd: 10,
  });
  assert.equal(failedStatus.valid, false);
});

test('isSafeExternalCheckoutUrl only allows valid https checkout URLs', () => {
  assert.equal(isSafeExternalCheckoutUrl('https://checkout.stripe.com/c/pay/cs_test_123'), true);
  assert.equal(isSafeExternalCheckoutUrl('http://insecure.example.com/pay'), false);
  assert.equal(isSafeExternalCheckoutUrl('javascript:alert(1)'), false);
  assert.equal(isSafeExternalCheckoutUrl(''), false);
});

test('parseBase64DataUrl decodes valid video/image data URLs and rejects invalid inputs', () => {
  const sample = Buffer.from('zelora-video-bytes').toString('base64');
  const parsed = parseBase64DataUrl(`data:video/mp4;base64,${sample}`);
  assert.ok(parsed);
  assert.equal(parsed.mimeType, 'video/mp4');
  assert.equal(parsed.buffer.toString('utf8'), 'zelora-video-bytes');

  assert.equal(parseBase64DataUrl('not-a-data-url'), null);
  assert.equal(parseBase64DataUrl('data:video/mp4;base64,'), null);
});

test('parseByteRangeHeader handles full, partial, suffix, and invalid HTTP ranges', () => {
  assert.deepEqual(parseByteRangeHeader(undefined, 1000), {
    kind: 'full',
    start: 0,
    end: 999,
  });
  assert.deepEqual(parseByteRangeHeader('bytes=0-499', 1000), {
    kind: 'partial',
    start: 0,
    end: 499,
  });
  assert.deepEqual(parseByteRangeHeader('bytes=500-', 1000), {
    kind: 'partial',
    start: 500,
    end: 999,
  });
  assert.deepEqual(parseByteRangeHeader('bytes=-200', 1000), {
    kind: 'partial',
    start: 800,
    end: 999,
  });
  assert.deepEqual(parseByteRangeHeader('bytes=1500-2000', 1000), {
    kind: 'invalid',
  });
});

test('themeUtils parses and resolves persisted themes safely', () => {
  assert.equal(parseStoredTheme('dark'), 'dark');
  assert.equal(parseStoredTheme('light'), 'light');
  assert.equal(parseStoredTheme('invalid'), null);
  assert.equal(resolveInitialTheme('dark'), 'dark');
  assert.equal(resolveInitialTheme(null, 'light'), 'light');
  assert.equal(resolveInitialTheme('unknown', 'dark'), 'dark');
});

test('shouldAutoScrollOnStreamUpdate respects manual scroll-up during streaming', () => {
  assert.equal(
    shouldAutoScrollOnStreamUpdate({ wasNearBottom: true, isNewUserMessage: false }),
    true
  );
  assert.equal(
    shouldAutoScrollOnStreamUpdate({ wasNearBottom: false, isNewUserMessage: false }),
    false
  );
  assert.equal(
    shouldAutoScrollOnStreamUpdate({ wasNearBottom: false, isNewUserMessage: true }),
    true
  );
});
