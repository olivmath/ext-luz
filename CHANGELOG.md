# Changelog

All notable changes to **ext-luz** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.5] — 2026-05-03

### Added
- Custom activity bar entry (`ext-luz`) with monochrome SVG icon (circle with center dot).
- Welcome view with quick-link to the Test Explorer.
- New extension icon (`img/luz-logo.png`) replacing the upstream Foundry logo.

### Changed
- Settings namespace renamed from `foundryExplorer.*` to `ext-luz.*` (`logpanel`, `logfile`).
- Internal class renamed `FoundryAdapter` → `ExtLuzAdapter`.
- Output channel renamed `Foundry Explorer Log` → `ext-luz`.
- Log namespace renamed `foundryExplorer` → `ext-luz`.

### Removed
- Unused `img/foundry-logo.png`.

## [0.1.0] — 2026-05-03

### Changed
- Renamed extension from `foundry-vscode-test-adapter` to `ext-luz`.
- Publisher is now `olivmath` (was `naps62`).
- Repository moved to https://github.com/olivmath/ext-luz.
- Description and category updated (`Other` → `Testing`).

### Notes
- Behavior is unchanged from upstream `naps62/foundry-vscode-test-adapter@0.0.1`.
- Native VS Code Test API (`vscode.tests.createTestController`) migration and the
  remaining README TODOs (failure details, parser fix, tree polish) ship in v0.2.

### Credits
- Original work by [Miguel Palhas (naps62)](https://github.com/naps62).
