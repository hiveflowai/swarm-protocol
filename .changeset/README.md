# Changesets

Every pull request that changes a published package adds a changeset:

```bash
npx changeset
```

Pick the packages, the bump (`patch` for fixes, `minor` for features — while we are on 0.x a `minor` may break), and write one line for the changelog. All `@swarmprotocol/*` packages share one version.

On `main`, the release workflow opens a "Version packages" pull request; merging it publishes to npm.
