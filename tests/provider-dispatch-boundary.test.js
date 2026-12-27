import test from 'node:test';
import assert from 'node:assert/strict';

import { annotatePreTransmissionFailure, classifyProviderTransportFailure, providerFailureState }
  from '../provider-dispatch-boundary.js';

test('transport policy preserves retryable failures and exports only safe route identifiers', () => {
  for (const status of [408, 409, 413, 425, 429, 502, 503, 504]) {
    const error = Object.assign(new Error('upstream'), { status });
    assert.equal(providerFailureState(classifyProviderTransportFailure(error).code), 'pending_recovery');
    assert.notEqual(error.sme_recovery_blocked, true);
  }
  for (const endpoint_category of ['direct-stream', 'sillytavern-proxy', 'https://private.example/key']) {
    const error = Object.assign(new Error('private message'), {
      status: 403, sme_request_diagnostics: { endpoint_category },
    });
    const failure = classifyProviderTransportFailure(error);
    assert.equal(failure.endpoint_category, endpoint_category.startsWith('https:') ? undefined : endpoint_category);
    assert.equal(providerFailureState(failure.code), 'blocked');
    assert.equal(error.sme_request_diagnostics.retry_eligible, false);
    assert.doesNotMatch(JSON.stringify(failure), /private/);
  }
});

test('pre-transmission annotation preserves the root exception and forbids provider retry', () => {
  const root = Object.assign(new Error('checkpoint validation failed'), {
    code: 'SME_NON_SERIALIZABLE_DOMAIN_DATA',
    sme_failure_stage: 'registration_publication',
    sme_serialization_path: '$.metadata.invalid',
  });

  const result = annotatePreTransmissionFailure(root);

  assert.equal(result, root);
  assert.equal(result.code, 'SME_NON_SERIALIZABLE_DOMAIN_DATA');
  assert.equal(result.sme_failure_stage, 'registration_publication');
  assert.equal(result.sme_serialization_path, '$.metadata.invalid');
  assert.equal(result.sme_provider_request_sent, false);
  assert.equal(result.sme_request_diagnostics.transport_started, false);
  assert.equal(result.sme_request_diagnostics.provider_call_required, false);
  assert.equal(result.sme_request_diagnostics.retry_eligible, false);
});

test('pre-transmission annotation creates a canonical local error for non-Error throws', () => {
  const result = annotatePreTransmissionFailure('storage rejected');
  assert.equal(result.code, 'SME_LOCAL_DISPATCH_PREPARATION_FAILED');
  assert.equal(result.sme_origin, 'local_execution');
  assert.equal(result.sme_failure_stage, 'provider_dispatch_publication');
  assert.equal(result.sme_provider_request_sent, false);
});
