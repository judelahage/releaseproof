---
"releaseproof": minor
---

`NPM_TOKEN` and `NODE_AUTH_TOKEN` are now only sent to `https://registry.npmjs.org/`. Before, they were sent to whatever `--registry` (or the Action's `registry` input) named, so a CI job that holds an npm publish token handed it to a mirror or a private registry. **If you check packages on another registry with a token from the environment, give it in the `.npmrc` line for that registry's host instead**, for example `//npm.example.com/:_authToken=${NPM_TOKEN}` (`actions/setup-node` with `registry-url` writes that line for `NODE_AUTH_TOKEN`), or pass `--token`. When a registry answers 401, 403 or "not found" while a token was held back, the error names the variable and the line to add.
