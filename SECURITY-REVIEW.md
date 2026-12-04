# Security Review — First Pass

Review date: 2026-11-28
Scope: contract and tenant authorization, owner isolation, role checks, and input validation.

| # | Severity | File | Lines | Vulnerability | Confidence | Status |
|---|----------|------|-------|---------------|------------|--------|
| 1 | 🔴 CRITICAL | `frontend/package-lock.json` | 3924 | `tinypool@1.1.1` falls within prototype-pollution-to-RCE advisories for test-runner worker options. | 10/10 | Open; dev dependency. |
| 2 | 🟠 HIGH | `backend/src/modules/tenants/tenants.service.ts` | 60–84 | `createTenantAccount()` can assign an account to a tenant ID without verifying tenant ownership. | 10/10 | Open. |
| 3 | 🟠 HIGH | `frontend/package-lock.json` | 3063 | `follow-redirects@1.16.1` falls within the sensitive-header handling advisory range. | 10/10 | Open; production dependency. |
| 4 | 🟠 HIGH | `frontend/package-lock.json` | 4045 | `vite@7.3.6` falls within multiple reported vulnerable ranges. | 10/10 | Open; dev dependency. |
| 5 | 🟡 MEDIUM | `backend/src/modules/contracts/contracts.service.ts` | 130–183 | Contract service replacement did not verify service building or active state. | 9/10 | Fixed here: validate building and active state before replacing rows. |
| 6 | 🟡 MEDIUM | `frontend/package-lock.json` | 2382 | `@vitest/mocker@3.2.7` falls within reported path-traversal/code-injection advisory ranges. | 10/10 | Open; dev dependency. |

## Verification

Contract route tests cover unauthenticated 401, tenant-role 403, cross-owner contract lookup 404, and invalid ID/body 400. Service tests cover owner-scoped contract lookup, resident capacity and ownership, and cross-building service rejection. Full per-route owner A/B HTTP verification remains pending: `backend/.env` targets a remote Neon database, so no registration or mutation request was sent. Reusable requests are in `backend/security.http`. Detailed results are in [`docs/kiem-tra-bao-mat.md`](docs/kiem-tra-bao-mat.md).

Dependency results: `npm audit --omit=dev` reports one HIGH production advisory (`follow-redirects`); `npm audit` reports five total advisories (1 moderate, 2 high, 2 critical). Dependencies were not upgraded in this change.
