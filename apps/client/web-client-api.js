(function () {
  const CACHE_KEY = 'coachsbc-client-web-cache';
  const cacheGet = () => {
    try { return JSON.parse(localStorage.getItem(CACHE_KEY) || '{}'); }
    catch (e) { return {}; }
  };
  const cacheSet = data => {
    localStorage.setItem(CACHE_KEY, JSON.stringify(data || {}));
    return true;
  };
  async function request(method, code, payload) {
    const response = await fetch(`/api/client-workspace${method === 'GET' ? `?code=${encodeURIComponent(code)}` : ''}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'x-client-code': String(code || ''),
      },
      body: method === 'PUT' ? JSON.stringify({ code, ...(payload || {}) }) : undefined,
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || `Sync failed (${response.status}).`);
    return result;
  }
  async function availabilityRequest(code, day) {
    const response = await fetch('/api/client-availability', {
      method: day ? 'PUT' : 'GET',
      headers: { 'x-client-code': String(code || ''), ...(day ? { 'Content-Type': 'application/json' } : {}) },
      body: day ? JSON.stringify(day) : undefined,
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !Array.isArray(result.days)) throw new Error(result.error || 'Could not sync availability. Try again when connected.');
    return result;
  }
  window.clientApi = {
    appVersion: async () => 'web-3.7.0',
    cacheGet: async () => cacheGet(),
    cacheSet: async data => cacheSet(data),
    workspaceGet: async code => {
      const result = await request('GET', code);
      cacheSet({ lastCode: String(code || '').trim().toUpperCase(), workspace: result.data });
      return result;
    },
    workspacePut: async (code, payload) => {
      const result = await request('PUT', code, payload);
      cacheSet({ lastCode: String(code || '').trim().toUpperCase(), workspace: result.data });
      return result;
    },
    availabilityGet: code => availabilityRequest(code),
    availabilityPut: (code, day) => availabilityRequest(code, day),
    sessionCheckout: async (code, requestId) => {
      const response = await fetch('/api/session-checkout', {
        method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, requestId }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'We couldn’t open checkout. Please try again.');
      return result;
    },
    discordAvatarLookup: async (code, discordId) => {
      const response = await fetch(`/api/discord-avatar?id=${encodeURIComponent(discordId)}`, {
        headers: { 'x-client-code': String(code || '') },
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || result.msg || 'Discord avatar lookup failed.');
      return result;
    },
  };
})();
