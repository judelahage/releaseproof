---
"releaseproof": minor
---

Check a package before it is published: `releaseproof check --tarball <file> --repo <url> --commit <sha>` compares a tarball on disk (for example the file `npm pack` wrote) with a clean rebuild of the commit you name, and the Action has a matching `tarball` input. No registry is contacted in this mode, the source is always "named by you, not certified by provenance", and `provenance-missing` is an `info` note. In the JSON report `package.origin` can now be `"local"`, with `package.file` (the file's base name) instead of `package.registry`.
