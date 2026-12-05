# Multi-Agent Negotiation Simulator

An interactive full-stack negotiation studio where autonomous AI agents—or a human participant via text or voice in Practice Mode—negotiate multi-issue agreements across structured scenarios with live ZOPA analytics, deadlock detection, and post-negotiation coaching.

## 🌐 Live Deployments

| Service | Platform | Live URL |
|---|---|---|
| **Frontend Application** | Vercel | https://negotiation-ai-2.vercel.app/ |
| **Backend API** | Render | https://negotiation-ai-2.onrender.com/ |

---

## Overview & Key Features

- **Two Arena Modes:**
  - **AI vs AI Simulation Mode:** Configure agent personalities (`Aggressive`, `Collaborative`, `Risk-Averse`), reservation limits, and round caps, then step turn-by-turn or run the full autonomous negotiation loop.
  - **Human vs AI Practice Mode:** Take either negotiating seat and bargain directly against the AI across multiple rounds using structured counteroffers, reasoning, or browser **Voice Input** (`Web Speech API` in Chrome/Edge).
- **Pre-Built Scenarios (`scenarios/`):**
  - `vendor_pricing` — Bulk order unit price negotiation (`price`).
  - `job_offer` — Compensation & hybrid work arrangement (`salary`, `remote_days`).
  - `project_budget_allocation` — Project funding vs total budget cap (`project_allocation`, `total_budget`).
- **Reasoning & Guardrails (`backend/llm_engine.py`, `backend/counteroffer.py`):**
  - Supports any OpenAI-compatible LLM API (Groq by default) with concession curves, reservation-limit guardrails, and an automatic offline **rule-based fallback** when no API key is configured.
- **Deadlock Detection & Resolution (`backend/deadlock.py`):**
  - Detects stalls, repeated rejections, or max-round impasses and triggers progressive resolution steps (compromise suggestions, stance adjustments, final round).
- **Post-Interaction Outcome Dossier & Analytics:**
  - Computes resolution quality scores (`Surplus`, `Reciprocity`, `Pacing`, `ZOPA Safety`), sentiment journeys, personalized coaching recommendations, and multi-session analytics.
- **Authentication & Persistence:**
  - **Firebase Authentication** for Email/Password sign-up/sign-in, Google OAuth, password reset emails, and Remember Me persistence.
  - **Supabase (PostgreSQL + RLS)** for cloud simulation history, with automatic fallback to local **SQLite** (`backend/app_data.db`) and browser `localStorage`.

---

## Tech Stack

| Layer | Technologies | Purpose |
|---|---|---|
| **Frontend** | React 19, Vite, Tailwind CSS, Lucide React | Interactive UI, negotiation arena, voice input, charts & modals |
| **Backend** | Python 3.12+, FastAPI, Uvicorn, Pydantic, HTTPX | REST API, scenario loading, config validation, turn orchestration, LLM HTTP calls |
| **AI / Logic** | Groq / OpenAI-compatible Chat API, Rule-Based Concession Engine | Agent reasoning, counteroffer generation, and deterministic fallback |
| **Auth** | Firebase Authentication (`firebase/auth`) | Email/Password, Google Sign-In, password reset, session persistence |
| **Database** | Supabase PostgreSQL (RLS) & SQLite (`backend/auth_db.py`) | Cloud & local persistence for simulation history |
| **Testing & Lint** | Pytest, Node `node:test`, ESLint | Backend API/engine unit & integration tests, frontend unit tests & linting |

---

## Project Structure

```text
multi-agent-negotiation-simulator/
├── .env.example                 # Root backend/LLM environment template
├── supabase_schema.sql          # Supabase PostgreSQL schema & RLS policies
├── orchestrator.py              # CLI/root orchestrator entry point
├── scenarios/                   # Scenario JSON templates & personalities.json
├── backend/
│   ├── main.py                  # FastAPI app & CORS configuration
│   ├── server.py                # Uvicorn launcher (python -m backend.server)
│   ├── config.py                # Host, port, and reload settings
│   ├── orchestrator.py          # Turn lifecycle, Practice Mode pause, terminal checks
│   ├── llm_engine.py            # LLM prompts, guardrails & rule-based fallback
│   ├── counteroffer.py          # Scenario-aware offer evaluator
│   ├── deadlock.py              # Stall/deadlock detection & resolution ladder
│   ├── scoring_engine.py        # Resolution quality scoring
│   ├── analytics.py             # Multi-session & summary analytics
│   ├── auth_db.py               # Local SQLite persistence
│   ├── routers/                 # FastAPI route modules
│   └── requirements.txt         # Python dependencies
├── frontend/
│   ├── .env.example             # Frontend Vite environment template
│   ├── package.json             # Node scripts & dependencies
│   ├── src/
│   │   ├── components/          # Arena, Config, HumanInput, Login, Dashboard, Modals
│   │   └── services/            # api.js, firebase.js, supabase.js, practiceSession.js
│   └── tests/                   # Frontend unit tests (practiceSession.test.js)
├── tests/                       # Pytest suite (API, orchestrator, LLM, deadlock, scoring)
└── docs/                        # API, LLM engine, deadlock, and setup guides
```

---

## Setup & Installation

### 1. Clone the Repository
```bash
git clone https://github.com/Diksha-Sh/multi-agent-negotiation-simulator.git
cd multi-agent-negotiation-simulator
```

### 2. Backend Setup (Python / FastAPI)
```bash
pip install -r backend/requirements.txt
```

Create the root `.env` file from [`.env.example`](.env.example):
```bash
cp .env.example .env   # On Windows PowerShell: copy .env.example .env
```

Start the backend server (runs on `http://127.0.0.1:8000`, Swagger docs at `/docs`):
```bash
python -m backend.server
```

### 3. Frontend Setup (React / Vite)
```bash
cd frontend
npm install
```

Create `frontend/.env.local` from [`frontend/.env.example`](frontend/.env.example):
```bash
cp .env.example .env.local   # On Windows PowerShell: copy .env.example .env.local
```

Start the Vite dev server (runs on `http://localhost:5173`):
```bash
npm run dev
```

### 4. Optional Cloud Setup
- **Groq / OpenAI LLM:** Add your `LLM_API_KEY` to root `.env`. Without a key (or with `LLM_ENABLED=false`), the backend automatically runs its rule-based engine.
- **Firebase Auth:** Enable **Email/Password** and **Google** in Firebase Console -> Authentication -> Sign-in method, ensure `localhost` is in **Authorized domains**, and set `VITE_FIREBASE_*` in `frontend/.env.local`.
- **Supabase History:** Run [`supabase_schema.sql`](supabase_schema.sql) in the Supabase SQL Editor and set `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` in `frontend/.env.local` (see [`docs/supabase_setup.md`](docs/supabase_setup.md)).

---

## Environment Variables

### Root `.env` (Backend & LLM Engine)
See [`.env.example`](.env.example):

| Variable | Default | Description |
|---|---|---|
| `LLM_API_KEY` | *(empty)* | API key for Groq (default) or any OpenAI-compatible provider (`GROQ_API_KEY` / `OPENAI_API_KEY` also supported) |
| `LLM_BASE_URL` | `https://api.groq.com/openai/v1` | OpenAI-compatible API base URL (e.g. `https://api.openai.com/v1` for OpenAI) |
| `LLM_MODEL` | `openai/gpt-oss-120b` | Model name (e.g. `gpt-4o-mini` for OpenAI) |
| `LLM_TEMPERATURE` | `0.4` | Sampling temperature |
| `LLM_TIMEOUT` | `30` | HTTP request timeout in seconds |
| `LLM_MAX_TOKENS` | `1500` | Maximum completion tokens |
| `LLM_ENABLED` | `true` | Set to `false` to force the rule-based engine even when a key is present |
| `API_HOST` | `127.0.0.1` | FastAPI server bind host (optional) |
| `API_PORT` | `8000` | FastAPI server port (optional) |
| `API_RELOAD` | `true` | Enable Uvicorn auto-reload (optional) |
| `AUTH_DB_PATH` | `backend/app_data.db` | Custom SQLite database file path (optional) |

### `frontend/.env.local` (Frontend Vite Client)
See [`frontend/.env.example`](frontend/.env.example):

| Variable | Default | Description |
|---|---|---|
| `VITE_API_URL` | `http://127.0.0.1:8000` | Backend FastAPI base URL |
| `VITE_BACKEND_URL` | *(empty)* | Fallback backend URL if `VITE_API_URL` is unset |
| `VITE_SUPABASE_URL` | *(empty)* | Supabase Project URL (`https://<project-id>.supabase.co`) |
| `VITE_SUPABASE_ANON_KEY` | *(empty)* | Supabase `anon` / `publishable` key |
| `VITE_FIREBASE_API_KEY` | *(empty)* | Firebase Web API key |
| `VITE_FIREBASE_AUTH_DOMAIN` | *(empty)* | Firebase Auth domain (`<project-id>.firebaseapp.com`) |
| `VITE_FIREBASE_PROJECT_ID` | *(empty)* | Firebase Project ID |
| `VITE_FIREBASE_STORAGE_BUCKET` | *(empty)* | Firebase Storage bucket |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | *(empty)* | Firebase Cloud Messaging sender ID |
| `VITE_FIREBASE_APP_ID` | *(empty)* | Firebase Web App ID |
| `VITE_FIREBASE_MEASUREMENT_ID` | *(empty)* | Google Analytics / Measurement ID (optional) |

> **Security:** `.env` and `*.local` (`frontend/.env.local`) are ignored by Git—never commit real API keys.

---

## Running Tests & Checks

```bash
# Backend unit & API tests (from repository root)
python -m pytest -v

# Frontend unit tests, lint & production build (from frontend/)
cd frontend
node --test tests/practiceSession.test.js
npm run lint
npm run build
```

---

## Documentation

- [`docs/backend_api.md`](docs/backend_api.md) — Backend endpoints, request/response schemas
- [`docs/llm_engine.md`](docs/llm_engine.md) — LLM engine setup, guardrails, and fallback behavior
- [`docs/deadlock.md`](docs/deadlock.md) — Deadlock detection rules and resolution ladder
- [`docs/supabase_setup.md`](docs/supabase_setup.md) — Supabase table and RLS setup guide

## License

This project is licensed under the MIT License — see [`LICENSE`](LICENSE).
