---
name: FreightBid quality bar
description: The user expects cross-page form and API validation rather than isolated fixes.
---

For FreightBid, when fixing a broken field or workflow, trace it through the UI form, API schema and validation, persistence, and every list, detail, or dashboard surface that consumes it. Check related role workflows for the same class of mismatch and fix them within the requested scope.

**Why:** the user asked to work through the app and ensure all fields work, rather than repeat fixes one page at a time.

**How to apply:** verify the full data path and role-specific views, then test both the visible behavior and server-side enforcement.
