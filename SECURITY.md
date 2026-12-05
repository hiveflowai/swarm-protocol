# Security policy

Swarm Protocol decides who may do what inside an app, so security reports are taken seriously.

## Reporting a vulnerability

Please **do not open a public issue**. Use GitHub's private vulnerability reporting ("Report a vulnerability" in the Security tab of this repository). Include the affected package and version, a description, and steps to reproduce.

We aim to acknowledge reports within 3 business days and to ship a fix or mitigation for confirmed issues as fast as their severity requires.

## Scope

Of particular interest:

- Any way for an `agent` or `voice` caller to approve its own request, or to reach a `critical` action without a click.
- Bypassing the never-by-voice rules or `data-swarm-never` controls.
- Cross-organization access (one tenant reading or changing another's data, approvals, audit or brain).
- Breaking the audit hash chain without detection.
- OAuth flaws (PKCE, redirect URI handling, token rotation).
