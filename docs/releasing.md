# Releasing

**English** | [Português (Brasil)](pt-BR/releasing.md)

For maintainers. Versions follow [stability.md](stability.md).

## Branches

| Branch | Holds | Who writes to it |
|---|---|---|
| `main` | The next release; each release is a tagged commit on it | Pull requests only |
| `release/vX.Y.Z` | One release being prepared | Maintainers: version, changelog, last fixes |
| feature branches | One change | Anyone, then a pull request into `main` |

## Branch protection

`main` accepts changes only through pull requests whose CI checks passed.
In the repository settings, Branches, add a rule for it with these required
status checks: `lint`,
`test (node 20, ubuntu-latest)`, `test (node 22, ubuntu-latest)`,
`test (node 24, ubuntu-latest)`, `test (node 22, macos-latest)`, `coverage`,
`package`; and no force pushes or deletions. A renamed CI job must be renamed
in the rule too, or every pull request waits for a check that never runs.

## Steps

1. **Choose the version.** A patch for fixes only; a minor version for
   features, or for any change listed under **Breaking**.
2. **Cut the release branch** from `main`: `release/vX.Y.Z`.
3. **Changelog.** Rename **Unreleased** in `CHANGELOG.md` to the version and
   date. Every breaking change has its migration steps, and
   [stability.md](stability.md) has the migration table for it.
4. **Version numbers.** Set the version in `package.json`,
   `.claude-plugin/plugin.json` (and in `.claude-plugin/marketplace.json` if it
   names one), and in the version badge of both READMEs. A change of a config
   format also bumps `SCHEMA_VERSION` in `engine/lib/project.mjs` and
   `schemaVersion` in the templates.
5. **Checks.** On a clean clone of the release branch:

   ```bash
   npm ci && npm run lint && npm test && npm run check
   ```

   ```bash
   npm pack --dry-run
   ```

   The CI `package` job installs the tarball and runs it; it must be green.

   Then one real run with the current Claude Code, in a throwaway project
   (the tests only use a stand-in binary):

   ```bash
   patternflow run --smoke
   ```

   And the plugin, installed by the real Claude Code from the checkout into a
   throwaway home folder:

   ```bash
   npm run smoke:plugin
   ```
6. **Merge into `main`** with a pull request from the release branch, then tag
   the merge commit `vX.Y.Z` and publish a GitHub release with the changelog
   section as its notes.
7. **Open the next cycle.** Add an empty **Unreleased** section to the
   changelog on `main`.
8. **Publish** `@patternflow/cli`: `npm publish` from the tag (public by
   `publishConfig`), by a member of the `patternflow` organization on npm.
   Once the package exists, npm's trusted publishing can let a release
   workflow publish it without a stored token.

A fix that cannot wait for the next release: branch `hotfix/vX.Y.Z` from
`main`, then the same steps 3 to 8.

A security fix follows [SECURITY.md](../SECURITY.md): fix privately, release,
then publish the advisory.
