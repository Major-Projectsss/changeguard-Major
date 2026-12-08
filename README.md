# ChangeGuard
> **AI-Native Software Reliability & Autonomous Deployment Safety Control Plane**

ChangeGuard is an enterprise-grade software-change safety and progressive deployment control platform. It sits conceptually between continuous integration (CI/CD) and production observability, answering the critical question:

> *"Given this exact software change, the current system state, and historical behavior, how safely should this change be released?"*

---

## 1. The Core Problem & Philosophy

* **Traditional CI/CD** answers: *"Did the build and unit tests pass?"*
* **Observability (APM / OpenTelemetry)** answers: *"What is happening in production right now?"*
* **ChangeGuard** answers: *"What is the blast radius and failure probability of this exact commit, what canary release policy should be mandated, and how do we autonomously contain incidents before users are impacted?"*

```
Developer / AI Coding Agent
            ↓
      GitHub PR / Commit
            ↓
      ChangeGuard Ingestion
            ↓
       Change Analysis
            ↓
     Change Impact Analysis (Blast Radius)
            ↓
        Risk Engine (0-100 Score & Explanations)
            ↓
       Release Policy (Canary 5% → 25% → 50% → 100%)
            ↓
     Canary / Staged Rollout (Argo Rollouts)
            ↓
      Production Telemetry (Prometheus / OTel)
            ↓
    Verification Engine (Signal Threshold Evaluation)
            ↓
    ┌────────┴────────┐
    ↓                 ↓
 PROMOTE          PAUSE / ROLLBACK
    ↓                 ↓
 100% Traffic    Failure Contained (< 5% Blast Radius)
            ↓
      Outcome History & Learning Loop
```

---

## 2. Tech Stack & Architecture

### Full-Stack Architecture
* **Frontend**: React 18, TypeScript (Strict), Vite 6, Tailwind CSS 3, Recharts, Lucide React
* **Backend**: Fastify 5, TypeScript, Node.js v22, `@fastify/jwt`, `@fastify/cors`, `@fastify/rate-limit`, `bcryptjs`
* **Database**: MongoDB Atlas (`mongodb` driver v7.7.0) with an automated in-memory resilient fallback
* **API Protocol**: REST (`/api/v1`) with JSON envelope unwrapping, Bearer JWT authentication, and RFC-compliant payload serialization
* **Architecture Pattern**: Dual-Mode Architecture (Seamless switching between **Live API Mode** and **Demo Mode**)

```
┌─────────────────────────────────────────────────────────────┐
│                    React + Vite Frontend                    │
│    (http://localhost:5173 - Mode: Live API / Demo Mode)     │
└───────────────┬─────────────────────────────▲───────────────┘
                │                             │
    HTTP Requests (JWT Auth)         Live State Updates
                │                             │
┌───────────────▼─────────────────────────────┴───────────────┐
│                    Fastify Core API Server                  │
│             (http://localhost:3000/api/v1)                  │
└───────────────┬─────────────────────────────▲───────────────┘
                │                             │
         MQL Driver Queries             Change Events
                │                             │
┌───────────────▼─────────────────────────────┴───────────────┐
│               MongoDB Atlas (or In-Memory Fallback)         │
│  (users, changes, deployments, services, policies, etc.)    │
└─────────────────────────────────────────────────────────────┘
```

---

## 3. Project Status & Live Integration Matrix

ChangeGuard supports two independent data-source modes controlled by the `Topbar` toggle or `VITE_DATA_SOURCE`:
1. **Live API Mode (`VITE_DATA_SOURCE=live`)**: Connects directly to Fastify `:3000` and MongoDB Atlas. Errors surface with retry banners; **no silent mock fallbacks**.
2. **Demo Mode (`VITE_DATA_SOURCE=demo`)**: Uses client-side `SimulationContext` and mock fixtures without firing network calls.

### Integration Status by Module

| Module / Feature | Live Backend Endpoint | Database Persistence | Status |
|---|---|---|---|
| **Authentication (Login & Session)** | `POST /api/v1/auth/login`<br>`GET /api/v1/auth/me` | MongoDB Atlas `users` | **100% Connected** |
| **RBAC Route Protection** | Header `Authorization: Bearer <JWT>` | Fastify Auth Middleware | **100% Connected** |
| **Changes (PR List & Filters)** | `GET /api/v1/changes` | MongoDB Atlas `changes` | **100% Connected** |
| **Changes (Change Detail & AST Diff)** | `GET /api/v1/changes/:id` | MongoDB Atlas `changes` | **100% Connected** |
| **Changes (Policy Approve)** | `POST /api/v1/changes/:id/approve` | MongoDB Atlas `changes` | **100% Connected** |
| **Changes (Block / Reject)** | `POST /api/v1/changes/:id/reject` | MongoDB Atlas `changes` | **100% Connected** |
| **Deployments (Rollout List)** | `GET /api/v1/deployments` | MongoDB Atlas `deployments` | **100% Connected** |
| **Deployments (Control Room Detail)** | `GET /api/v1/deployments/:id` | MongoDB Atlas `deployments` | **100% Connected** |
| **Deployments (Canary Promotion)** | `POST /api/v1/deployments/:id/promote` | MongoDB Atlas `deployments` | **100% Connected** |
| **Deployments (Pause Rollout)** | `POST /api/v1/deployments/:id/pause` | MongoDB Atlas `deployments` | **100% Connected** |
| **Deployments (Automated Rollback)** | `POST /api/v1/deployments/:id/rollback` | MongoDB Atlas `deployments` | **100% Connected** |
| **Deployments (Inject Failure Spike)** | `POST /api/v1/deployments/:id/simulate-failure` | MongoDB Atlas `deployments` | **100% Connected** |
| **Deployments (Simulate Recovery)** | `POST /api/v1/deployments/:id/simulate-recovery` | MongoDB Atlas `deployments` | **100% Connected** |
| **Services Catalog** | `GET /api/v1/services` | MongoDB Atlas `services` | *Ready for Teammate* |
| **Release Policies Editor** | `GET /api/v1/policies` | MongoDB Atlas `policies` | *Ready for Teammate* |
| **Incidents & Postmortems** | `GET /api/v1/incidents` | MongoDB Atlas `incidents` | *Ready for Teammate* |
| **Impact Graph (Blast Radius)** | `GET /api/v1/impact-graph` | Microservice Topology | *Ready for Teammate* |
| **Audit Log & Forensic Trace** | `GET /api/v1/audit-log` | MongoDB Atlas `audit_logs` | *Ready for Teammate* |
| **DORA & Risk Analytics** | `GET /api/v1/analytics/summary` | Telemetry Aggregation | *Ready for Teammate* |
| **Integrations Connectors** | `GET /api/v1/integrations` | MongoDB Atlas `integrations`| *Ready for Teammate* |
| **Team & Settings Management** | `GET /api/v1/team`, `GET /api/v1/settings`| MongoDB Atlas `settings` | *Ready for Teammate* |

---

## 4. Teammate Handover Guide (Phase 2 Roadmap)

The backend **already contains the complete controllers, repositories, validators, routes, and seeded MongoDB collections** for all remaining modules! 

To connect any remaining module from mock data to the real backend, follow the **3-Step Service & Hook Pattern** established in Phase 1:

```
[Service Layer] (src/services/*.service.ts)
   └── Checks `isLiveMode()`: calls `apiClient.get/post(...)`, else returns `mock*.ts`
[Hook Layer] (src/hooks/use*.ts)
   └── Mode-aware: provides `data`, `loading`, `error`, `refetch`, listens to `cg:data-source-change`
[Page / Component] (src/pages/*)
   └── Renders `<Skeleton>` on loading, error alert on failure, and connects user action triggers
```

### Flow-by-Flow Implementation Steps for Teammates

#### Flow 1: Services Catalog
* **Files to Update**: `src/services/services.service.ts` & `src/hooks/useServices.ts`
* **Backend Endpoints Available**:
  * `GET /api/v1/services` — List microservices (returns array of services with uptime, tier, and SLAs).
  * `GET /api/v1/services/:id` — Service details by ID or slug (`srv-checkout`).
  * `POST /api/v1/services/sync` — Triggers service catalog discovery sync.
* **Database Collection**: `services` (4 documents seeded in MongoDB Atlas).

#### Flow 2: Release Policies
* **Files to Update**: `src/services/policies.service.ts` & `src/hooks/usePolicies.ts`
* **Backend Endpoints Available**:
  * `GET /api/v1/policies` — List guardrail policies.
  * `GET /api/v1/policies/:id` — Policy details with staged traffic rules and thresholds.
  * `POST /api/v1/policies` — Create new release policy.
  * `PUT /api/v1/policies/:id` — Update existing policy.
  * `PATCH /api/v1/policies/:id/rules` — Update canary thresholds and health metric signals.
  * `GET /api/v1/policies/:id/versions` — Audit history of policy revisions.
* **Database Collection**: `policies` (2 documents seeded in MongoDB Atlas).

#### Flow 3: Incidents & Postmortems
* **Files to Update**: `src/services/incidents.service.ts` & `src/hooks/useIncidents.ts`
* **Backend Endpoints Available**:
  * `GET /api/v1/incidents` — List production incidents.
  * `GET /api/v1/incidents/:id` — Incident details with linked PR, deployment, and blast radius.
  * `POST /api/v1/incidents` — Create incident record.
  * `PATCH /api/v1/incidents/:id/status` — Transition status (`INVESTIGATING` &rarr; `CONTAINED` &rarr; `RESOLVED`).
  * `PATCH /api/v1/incidents/:id/rca` — Update AI root cause analysis and recommendations.
* **Database Collection**: `incidents` (7 documents seeded in MongoDB Atlas).

#### Flow 4: Impact Graph & Blast Radius
* **Files to Update**: `src/services/impactGraph.service.ts` (create) & `src/components/graph/ImpactGraph.tsx`
* **Backend Endpoints Available**:
  * `GET /api/v1/impact-graph` — Full dependency graph (nodes and edges for all microservices, databases, and message queues).
  * `GET /api/v1/impact-graph/:serviceId` — Sub-graph blast radius isolated to a specific service.
* **Data Sources**: Aggregated dynamically by the backend from services, dependencies, and active deployments.

#### Flow 5: Audit Log
* **Files to Update**: `src/services/audit.service.ts` & `src/hooks/useAudit.ts`
* **Backend Endpoints Available**:
  * `GET /api/v1/audit-log` — Paginated immutable forensic log of all operator signoffs and autonomous controller actions.
  * `GET /api/v1/audit-log/export` — Streamed CSV export for compliance reviews.
* **Database Collection**: `audit_logs` (14 documents seeded in MongoDB Atlas).

#### Flow 6: Analytics & DORA Metrics
* **Files to Update**: `src/services/analytics.service.ts` & `src/hooks/useAnalytics.ts`
* **Backend Endpoints Available**:
  * `GET /api/v1/analytics/summary` — Aggregate safety KPIs, blocked changes, and automated containment counts.
  * `GET /api/v1/analytics/dora` — DORA metrics: Deployment Frequency, Lead Time, Change Failure Rate, and MTTR.
  * `GET /api/v1/analytics/risk-calibration` — Heuristic calibration curve data.

#### Flow 7: Team & Organization Settings
* **Files to Update**: `src/pages/Settings/TeamSettings.tsx` & `src/pages/Settings/*.tsx`
* **Backend Endpoints Available**:
  * `GET /api/v1/team` — List organization users and RBAC roles.
  * `POST /api/v1/team/invite` — Invite new team member with role.
  * `PATCH /api/v1/team/:userId` — Update member role.
  * `DELETE /api/v1/team/:userId` — Remove team member.
  * `GET /api/v1/settings` — Get organization settings.
  * `PATCH /api/v1/settings/:section` — Update settings section (`general`, `security`, `environments`, `notifications`, `ai`).

---

## 5. Recommended Implementation Sequence

To maintain steady progress and deliver verified vertical slices, complete the remaining tasks in this sequence:

```
Step 1: Services Catalog           (Read-only, maps cleanly to UI)
         ↓
Step 2: Impact Graph               (Visual blast radius from service topology)
         ↓
Step 3: Incidents & Postmortems    (Directly linked to deployments and services)
         ↓
Step 4: Release Policies           (Enables policy customization and rule editing)
         ↓
Step 5: Audit Logs & Analytics     (Compliance audit trail & DORA charts)
         ↓
Step 6: Settings & Team RBAC       (Member invitation and organization config)
```

---

## 6. Local Setup & Quick Start

### Prerequisites
* **Node.js**: v18+ or v22+
* **npm**: v9+ or v10+
* **MongoDB**: Connected to cloud MongoDB Atlas (or local fallback)

### Step 1: Clone and Checkout Branch
```bash
git clone <repo-url>
cd majorproject
git checkout latestVarad
```

### Step 2: Environment Configuration
Copy the template to create `.env`:
```bash
cp .env.example .env
```
Ensure `.env` contains:
```env
VITE_API_BASE_URL=http://localhost:3000/api/v1
VITE_DATA_SOURCE=live
```

### Step 3: Run Both Servers

Open two terminal windows:

**Terminal 1 — Backend API Server (`http://localhost:3000`):**
```bash
cd backend
npm install
npm run dev
```

**Terminal 2 — Frontend Application (`http://localhost:5173`):**
```bash
npm install
npm run dev
```

### Step 4: Access Application
Open [http://localhost:5173](http://localhost:5173) in your browser. You will be greeted by the ChangeGuard Login page.

---

## 7. Default Testing Credentials & RBAC Roles

The database is pre-seeded with 5 test accounts across all ChangeGuard roles. Use the quick-fill buttons on the login page or enter credentials manually:

| Email | Password | Role | System Permissions |
|---|---|---|---|
| `admin@acme.corp` | `password123` | `ADMIN` | Unrestricted access (approve changes, manage team, edit policies, trigger rollbacks) |
| `platform@acme.corp`| `password123` | `PLATFORM_ENGINEER`| Release policy approval, canary rollout promotion, pause, and rollback |
| `sre@acme.corp` | `password123` | `SRE` | Deployment control room operations, governance approvals, incident management |
| `approver@acme.corp` | `password123` | `APPROVER` | Change risk review and policy sign-off |
| `developer@acme.corp`| `password123` | `DEVELOPER` | Read-only access to changes and telemetry (RBAC restricts approval & deployment actions) |

---

## 8. Development Verification & Testing

Always verify TypeScript types and tests before pushing code:

```bash
# 1. Type check frontend without emitting files
npx tsc --noEmit

# 2. Production build check (Vite)
npm run build

# 3. Run backend unit & integration tests
npm test --prefix backend

# 4. Verify MongoDB seed document counts
npm run seed --prefix backend
```

---

## 9. License

Developed for the ChangeGuard Autonomous Deployment Safety and Software Change Risk Analysis research project.

<!-- GitHub webhook integration test -->
