---
name: FreightBid demo test data
description: Guardrails for development fixtures and demo wallet funding.
---

Keep reusable freight fixtures and test-wallet top-ups non-production. Seed money as integer cents, and top up each demo wallet only once to a balance that can support representative bid reserves. Preserve the normal ledger transfer path for bids.

**Why:** recurring top-ups would mask insufficient-balance behavior, while underfunded demo accounts cannot exercise the bid workflow.

**How to apply:** when adding demo accounts or fixtures, make them idempotent, use realistic test balances, and never grant test funds in production.
