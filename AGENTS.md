# uVM contributor instructions

This repository develops uVM, a TypeScript/TSX-to-bytecode embedded application platform. The original Moddable SDK is preserved in `reference/moddable/`; its instructions apply within that reference tree. New uVM code does not run under XS or use Moddable manifests.

- Keep compiler, portable runtime, renderer, and platform host responsibilities separate.
- The prototype's binary and desktop protocol contracts are in `docs/spec/package-v1.md`. Change producer, consumer, documentation, and tests together.
- Never evaluate application source in the simulator. The compiler emits `.uvm` files and the Rust runtime executes their instructions. Python only renders widgets and forwards events.
- Reject unsupported source syntax explicitly. Document language restrictions and implemented functionality separately from future plans.
- Validate packages before execution, bound execution and allocations, and clean up application resources on reset/disposal.
- Use `npm.cmd` on Windows when PowerShell's execution policy blocks `npm.ps1`. Do not change execution policy.
- Run `npm test` and `cargo test --workspace` for changes crossing the compiler/runtime boundary. GUI smoke tests must close their windows and child processes.
- Use tabs in JavaScript and JSON; follow Rust and Python formatter conventions in those languages.
- New source files should identify themselves as uVM code; no project license has been chosen. Preserve all notices in inherited sources.
- Do not modify the Moddable reference merely to implement uVM features. Never commit generated binaries, `node_modules`, Cargo `target`, or temporary output.

Current milestone: compile the TSX counter, execute the package in the Rust desktop runtime, render it in a native simulator, and verify reactive updates without hardware. ESP32-S3 and LVGL are subsequent milestones; simulator results are not hardware measurements.
