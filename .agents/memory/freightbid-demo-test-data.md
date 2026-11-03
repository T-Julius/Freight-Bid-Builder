---
name: FreightBid demo test data
description: Guardrails for development fixtures and demo wallet funding.
---

Keep reusable freight fixtures, demo credentials, and test-wallet top-ups non-production. Reconcile the published test password for existing demo accounts, not just newly inserted users. Seed money as integer cents, and top up each demo wallet only once to a balance that can support representative bid reserves. Preserve the normal ledger transfer path for bids.

**Why:** recurring top-ups would mask insufficient-balance behavior, while stale credentials or underfunded demo accounts make the test workflow unreliable.

**How to apply:** when adding demo accounts or fixtures, make them idempotent, keep credentials and test funds out of production, use realistic test balances, and never grant test funds in production.
