# uVM

A TypeScript/TSX-to-bytecode platform for reactive embedded applications.

**Current milestone: an experimental desktop compiler, Rust bytecode runtime, and native simulator.** Compile an application to a `.uvm` binary package and test its state, event handlers, and widget updates on your computer without a microcontroller.

The long-term design is in [docs/vision.md](docs/vision.md). It describes proposals beyond this implementation. ESP32-S3 firmware integration, LVGL rendering, hardware APIs, and device deployment are not implemented yet.

## Quick start

Requirements: Node.js 22+, Rust with Cargo and the host's native linker, and Python 3.10+ with Tk for the graphical simulator. The compiler pins TypeScript 5.9.3. The runtime uses only the Rust standard library and has no external Cargo dependencies. Python is not needed for headless execution.

From the repository root:

```sh
npm install
npm run build:counter
npm run sim
```

On Windows PowerShell, use `npm.cmd` in place of `npm` if the system execution policy blocks `npm.ps1`. No execution-policy change is needed.

The simulator opens a native window. Increase, Decrease, and Reset invoke bytecode handlers in the Rust process. The two dependent text widgets update without rebuilding the widget tree. The simulator's reset control remounts the entire application. Close the window to stop its runtime process.

The `run` command builds the Rust desktop host with Cargo automatically. To use an existing host executable, set `UVM_RUNTIME` or pass `--runtime PATH`. Set `UVM_PYTHON` to select a Python executable if needed.

## Compile and test your own package

```sh
node tools/uvm.mjs build examples/counter/app.tsx -o out/counter.uvm
node tools/uvm.mjs run out/counter.uvm
node tools/uvm.mjs run out/counter.uvm --headless --click 3 --click 3 --click 4
```

Headless mode emits JSON snapshots with widget IDs, state values, changed properties, executed-instruction counts, and active subscription counts. In the supplied counter, buttons 3, 4, and 5 are Increase, Decrease, and Reset. The command above produces count values 0, 1, 2, and 1, including the initial snapshot.

The simulator loads **the compiled `.uvm` package**, independently of its source file. The Rust process executes the instructions; Python only renders widgets and forwards events. This is an application simulator, not an ESP32 emulator: it cannot run ESP32 firmware `.bin`/ELF images or validate hardware timing, peripherals, PSRAM behavior, or physical display performance.

## Tests

```sh
npm test
npm run test:gui
python -m unittest discover -s tests -p test_simulator.py
```

`npm test` builds the desktop host and runs Rust unit tests plus compiler and cross-language integration tests. `test:gui` uses a hidden native window to load the counter package, click a button, check retained widgets, reset, and close. A working graphical desktop/Tk installation is required for that smoke test; headless CI can run `npm test` alone.

## Implemented language boundary

The first prototype supports a single exported `App` component with scalar state, a static View/Text/Button tree, text bindings, and event handlers. Supported operations include numeric arithmetic, scalar comparisons, boolean conditions, and assignments to state. Event handlers capture the component's state cells by stable IDs. Unsupported syntax is diagnosed at compilation.

This is a restricted TypeScript/TSX language. General objects, arrays, user-defined function calls/components, general closures, asynchronous code, dynamic widget trees, and full JavaScript coercion are outside this milestone. Numbers use f64; display formatting is a prototype conversion, not complete ECMAScript formatting conformance. See [the package and runtime contract](docs/spec/package-v1.md) for precise execution semantics.

Signals use live values. Components mount once; binding functions record state reads and replace their dependencies on reevaluation. Event writes are batched before dependent bindings run. This is not React's state snapshot model.

## Architecture and organization

```text
TSX source -> TypeScript frontend -> uVM instructions + widget metadata
           -> .uvm package -> Rust verifier / VM / reactive state
                          -> native desktop renderer
```

| Directory | Responsibility |
| --- | --- |
| `compiler/` | Type checking, supported-subset checks, expression lowering, binary emission |
| `runtime/` | Portable package reader, verifier, interpreter, state and reactive bindings; desktop protocol binary |
| `gui/` | Renderer contract and supported desktop layout semantics |
| `platforms/desktop/` | Python/Tk renderer and subprocess transport |
| `sdk/` | TypeScript declarations for the supported application API |
| `tools/` | Build/run CLI |
| `examples/counter/` | Runnable TSX application |
| `tests/` | Compiler, package, integration, and simulator checks |
| `docs/spec/` | Authoritative prototype binary/protocol contract |
| `docs/decisions/` | Implementation decisions and remaining work |
| `reference/moddable/` | Preserved original SDK; not linked into uVM |

Only implemented platforms have source directories. The planned ESP32-S3 port will live under `platforms/esp32s3/` when its implementation starts. Generated packages live in ignored `out/`; Rust build output lives in ignored `target/`.

## Prototype limits

The loader checks versions, checksum, byte lengths, references, instruction encodings, control flow, and register initialization. Runtime operations check scalar types and apply instruction and resource limits. This experimental interpreter is not a security-audited sandbox. CRC detects corruption and does not authenticate application packages. Signing, atomic device activation/rollback, configurable embedded heap allocation, and production scheduling remain future work.

The Tk renderer is an initial native desktop backend. It supports a small documented layout/style vocabulary and does not claim pixel-identical LVGL output. The runtime's platform boundary is intended to allow LVGL integration later without executing TypeScript on the device.

## Provenance and licensing

The full original Moddable checkout is preserved in [reference/moddable](reference/moddable), with its original notices and instructions. [reference/UPSTREAM.md](reference/UPSTREAM.md) records the exact baseline commit. Its Git history and upstream remote remain intact.

A license has not yet been selected for new uVM code. Existing notices in inherited code continue to identify their original licenses; the new prototype does not copy XS implementation code.
