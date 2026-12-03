// All calls from the frontend to the backend API (backend/main.py).
// Change the address with VITE_API_URL in frontend/.env.local (see .env.example).

export const API_BASE =
  import.meta.env.VITE_API_URL ||
  import.meta.env.VITE_BACKEND_URL ||
  'http://127.0.0.1:8000';

function formatErrorDetail(detail) {
  if (typeof detail === 'string') return detail;
  if (detail && typeof detail === 'object') {
    const errors = Array.isArray(detail.errors) ? detail.errors.join(' ') : '';
    return [detail.message, errors].filter(Boolean).join(': ') || JSON.stringify(detail);
  }
  return 'The backend returned an unexpected response.';
}

async function request(path, { method = 'GET', body } = {}) {
  const options = { method };
  if (body !== undefined) {
    options.headers = { 'Content-Type': 'application/json' };
    options.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, options);
  } catch (cause) {
    const error = new Error(
      `Cannot reach the backend at ${API_BASE}. Start it with: python -m backend.server`,
    );
    error.isNetworkError = true;
    error.cause = cause;
    throw error;
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = data && data.detail ? formatErrorDetail(data.detail) : response.statusText;
    const error = new Error(`Backend error ${response.status}: ${detail}`);
    error.status = response.status;
    throw error;
  }
  return data;
}

/** GET /api/health -> { status: "ok" } */
export function checkHealth() {
  return request('/api/health');
}

/** GET /api/scenarios -> all scenarios (for the scenario cards) */
export function getScenarios() {
  return request('/api/scenarios');
}

/** GET /api/scenarios/{id} -> one scenario with its agents */
export function getScenario(scenarioId) {
  return request(`/api/scenarios/${encodeURIComponent(scenarioId)}`);
}

/** GET /api/personalities -> the three personalities */
export function getPersonalities() {
  return request('/api/personalities');
}

/** POST /api/validate -> { valid, errors } for the config built on Start */
export function validateConfig(config) {
  return request('/api/validate', { method: 'POST', body: config });
}

/** POST /api/config -> { config, validation } built from a scenario and personality choices */
export function buildConfig(scenarioId, personalities = {}) {
  return request('/api/config', {
    method: 'POST',
    body: { scenario_id: scenarioId, personalities },
  });
}

/** POST /api/orchestrator/run -> execute negotiation loop with orchestrator */
export function runOrchestrator(config) {
  return request('/api/orchestrator/run', {
    method: 'POST',
    body: config,
  });
}

/** POST /api/orchestrator/step -> { turn, status, round, winner, engine } for the next turn only */
export function stepOrchestrator(config, history = []) {
  return request('/api/orchestrator/step', {
    method: 'POST',
    body: { config, history },
  });
}

/** POST /api/orchestrator/human-turn -> submit human participant move in Practice Mode */
export function submitHumanTurn(config, turn, history = [], autoRespond = true) {
  return request('/api/orchestrator/human-turn', {
    method: 'POST',
    body: { config, turn, history, auto_respond: autoRespond },
  });
}

/** POST /api/orchestrator/check-deadlock -> evaluate if negotiation has stalled */
export function checkDeadlockStatus(config, history = []) {
  return request('/api/orchestrator/check-deadlock', {
    method: 'POST',
    body: { config, history },
  });
}

/** GET /api/orchestrator/engine -> { mode: "llm" | "rule-based", model, base_url, counteroffer_module } */
export function getEngineStatus() {
  return request('/api/orchestrator/engine');
}

/** POST /api/summary -> Milestone 4 Post-Interaction Quality Score, Sentiment Timeline & Coaching */
export function getPostInteractionSummary(payload) {
  return request('/api/summary', {
    method: 'POST',
    body: payload,
  });
}

/** GET /api/analytics or POST /api/analytics -> Milestone 4 Multi-Session Performance Analytics */
export function getPerformanceAnalytics(sessions = null) {
  if (Array.isArray(sessions) && sessions.length > 0) {
    return request('/api/analytics', {
      method: 'POST',
      body: { sessions },
    });
  }
  return request('/api/analytics');
}

/** GET /api/analytics/demo-sessions -> 30 negotiations played by the engine (dashboard demo data) */
export function getDemoSessions() {
  return request('/api/analytics/demo-sessions');
}
