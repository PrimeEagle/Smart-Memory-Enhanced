/**
 * Marks a failure that occurred before the provider transport was invoked.
 * The original Error object and code are retained so controller settlement,
 * recovery selection, UI, and diagnostics observe one root failure.
 *
 * @param {unknown} value
 * @param {{ fallback_stage?: string }} options
 * @returns {Error & Record<string, any>}
 */
export function annotatePreTransmissionFailure(value, options = {}) {
  const error = value instanceof Error ? value
    : Object.assign(new Error(String(value ?? 'Local provider-dispatch preparation failed.')), {
      code: 'SME_LOCAL_DISPATCH_PREPARATION_FAILED', cause: value,
    });
  error.sme_origin ??= 'local_execution';
  error.sme_provider_request_sent = false;
  error.sme_failure_stage ??= options.fallback_stage
    ?? 'provider_dispatch_publication';
  error.sme_request_diagnostics ??= {};
  error.sme_request_diagnostics.transport_started = false;
  error.sme_request_diagnostics.transport_completed = false;
  error.sme_request_diagnostics.provider_call_required = false;
  error.sme_request_diagnostics.retry_eligible = false;
  return error;
}
/** Capture transport evidence without retaining provider bodies, URLs, or credentials. */
export function providerTransportStatus(error) {
  for (let current = error, depth = 0; current && depth < 8; current = current.cause, depth++) {
    const status = Number(current.status ?? current.response?.status ?? current.sme_request_diagnostics?.http_status);
    if (Number.isInteger(status) && status >= 100 && status <= 599) return status;
  }
  return null;
}

export function providerRequiresIntervention(reason) {
  const status = Number(/^provider_http_(4\d\d)$/.exec(String(reason))?.[1]);
  return status >= 400 && ![408, 409, 413, 425, 429].includes(status);
}

export function providerFailureState(reason) {
  return providerRequiresIntervention(reason) ? 'blocked' : 'pending_recovery';
}

export function describeProviderTransportFailure(error) {
  const status = providerTransportStatus(error);
  const http_status = Number.isInteger(status) && status >= 100 && status <= 599 ? status : null;
  const normalized_exception_class = ['Error', 'TypeError', 'AbortError', 'TimeoutError'].includes(error?.name)
    ? error.name : 'Error';
  const code = http_status ? `provider_http_${http_status}`
    : normalized_exception_class === 'AbortError' ? 'provider_request_aborted'
      : normalized_exception_class === 'TimeoutError' ? 'provider_request_timeout' : 'provider_transport_failure';
  const route = error?.sme_request_diagnostics?.endpoint_category;
  const endpoint = ['direct-stream', 'direct-nonstream', 'sillytavern-proxy', 'sillytavern-proxy-stream',
    'sillytavern-proxy-fallback', 'connection-manager-chat-completion'].includes(route)
    ? { endpoint_category: route } : {};
  return { code, http_status, ...endpoint, normalized_exception_class, failure_stage: 'provider_request',
    bounded_message: http_status ? `Provider returned HTTP ${http_status}.`
      : normalized_exception_class === 'TypeError' ? 'The browser transport rejected the request.'
        : code.replaceAll('_', ' ') };
}

export function classifyProviderTransportFailure(error) {
  const failure = describeProviderTransportFailure(error);
  if (providerRequiresIntervention(failure.code) && error && typeof error === 'object') {
    error.sme_recovery_blocked = true;
    error.sme_reason_code = failure.code;
    error.sme_request_diagnostics = { ...error.sme_request_diagnostics,
      http_status: failure.http_status, retry_eligible: false, provider_call_required: false,
      next_eligible_recovery_action: 'stop_blocked' };
  }
  return failure;
}
