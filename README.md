# ext-luz — Foundry tests for Visual Studio Code

---

**v0.1.x — early beta. Renamed from `foundry-vscode-test-adapter`. Native Test API migration coming in v0.2.**

---

[foundry]: https://book.getfoundry.sh/
[test-explorer]: https://marketplace.visualstudio.com/items?itemName=hbenl.vscode-test-explorer

![Screenshot](https://raw.githubusercontent.com/olivmath/ext-luz/main/img/sample.png)

Run [Foundry][foundry] Solidity test suites from VS Code's [Test Explorer][test-explorer].

## Install

```
code --install-extension olivmath.ext-luz
```

Or search for **ext-luz** in the Extensions view.

## Requirements

- VS Code with [Test Explorer UI][test-explorer] extension (auto-installed)
- [Foundry] (`forge`) on `PATH` or at `~/.foundry/bin/forge`

## Features & TODOs

- [x] list tests
- [x] run tests
- [ ] improve docs
- [ ] view test failure details
- [ ] debug tests (unlikely)
- [ ] improve suite tree structure and naming
- [ ] fix forge output for CLI integrations

## Roadmap

See [`SPEC.md`](./SPEC.md) for the live-tdd extension plan that builds on top of ext-luz.

## Credits

Originally forked from [`naps62/foundry-vscode-test-adapter`](https://github.com/naps62/foundry-vscode-test-adapter).
