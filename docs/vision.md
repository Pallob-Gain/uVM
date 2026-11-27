# uVM

**A lightweight virtual machine and reactive GUI platform for embedded systems.**

Write embedded applications in TypeScript and TSX, compile them to portable bytecode, and execute them directly on microcontrollers with a native reactive user interface — without a browser or a full JavaScript engine.

> **Project status:** Architecture and design phase. The examples, APIs, commands and implementation choices below are proposals, not yet implemented or benchmarked.

## Vision

uVM aims to bring the developer experience of modern web application frameworks to resource-constrained embedded devices. Its first target is the ESP32-S3, with a longer-term goal of supporting other microcontrollers and desktop platforms through a shared runtime and portable bytecode format.

The application should be independently deployable from the native firmware. Developers should be able to update application logic and interfaces without rebuilding the entire firmware image.

## Design goals

- Compile a practical subset of TypeScript and TSX into a compact, versioned bytecode format.
- Execute application logic inside a lightweight, isolated virtual machine.
- Provide React-inspired components, JSX, reactive state, event handlers and reusable UI elements.
- Update only affected UI properties or subtrees using fine-grained reactive dependencies rather than a virtual DOM.
- Render native widgets directly on embedded displays, including touchscreen support.
- Expose hardware peripherals through a controlled native API.
- Keep memory usage, execution overhead and scheduling behavior measurable and predictable.
- Support application updates independently of the base firmware and enable desktop development and testing.

## Architecture

```mermaid
flowchart TD
    A[TypeScript / TSX application] --> B[Compiler]
    B --> C[Versioned bytecode and resources]
    C --> D[Virtual machine]
    D <--> E[Reactive state engine and scheduler]
    E --> F[Native renderer abstraction]
    F --> G[LVGL backend]
    D <--> H[Native hardware API]
    G --> I[ESP-IDF and FreeRTOS]
    H --> I
    I --> J[ESP32-S3: display, touch and peripherals]
```

| Subsystem | Responsibility | Initial design candidate |
| --- | --- | --- |
| Compiler | Parse, type-check, analyze reactive dependencies and emit bytecode | Desktop TypeScript/TSX frontend and custom compiler backend |
| Virtual machine | Execute instructions, manage values, functions and application contexts | Portable Rust, typed register-based interpreter |
| Reactive engine | Track state dependencies, schedule updates and manage subscriptions | Compile-time bindings plus runtime dependency tracking |
| GUI | Widgets, styles, layout, input and animations | Platform-independent interface with LVGL backend |
| Hardware integration | GPIO, PWM, ADC, SPI, I²C, UART, networking and timers | ESP-IDF native APIs |
| Scheduling | VM execution, rendering and native tasks | FreeRTOS on ESP32-S3 |
| Development tools | Compile, simulate, debug and deploy apps | Desktop CLI and later VS Code integration |

The compiler should initially run on a desktop computer. A lightweight on-device compiler and browser-accessible editor can be considered later; running the full Microsoft TypeScript compiler on the MCU is not an initial goal.

## Example application

The following is an illustrative API, using a signal-based reactive state model and React-like TSX syntax:

```tsx
import { View, Text, Button, state } from "@uvm/ui";

export function App() {
    const count = state(0);

    return (
        <View style={{
            flex: 1,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: "#101010"
        }}>
            <Text style={{ fontSize: 32 }}>
                Counter: {count.value}
            </Text>
            <Text>Double: {count.value * 2}</Text>
            <Button onClick={() => count.value++}>Increase</Button>
            <Button onClick={() => count.value--}>Decrease</Button>
            <Button onClick={() => count.value = 0}>Reset</Button>
        </View>
    );
}
```

When `count.value` changes, the runtime should reevaluate the two dependent text bindings. The component does not need to be reexecuted in full, nor does the entire widget tree need to be recreated. The native GUI backend remains responsible for layout, invalidation and drawing as necessary.

The `@uvm/ui` package name and API are illustrative. React-like `useState` and compiler-specific `$state` syntax are alternative designs that must be evaluated before the public API is finalized. A signal model should not be presented as equivalent to React's state snapshot semantics.

## Compiler

Proposed compilation pipeline:

```text
TypeScript / TSX source
    -> Lexer / parser / AST
    -> Type checking and semantic analysis
    -> Intermediate representation (IR)
    -> Reactive dependency analysis and optimization
    -> Bytecode generation
    -> Application package (.uvm)
```

The initial language subset should include variables, numeric and Boolean values, strings, arrays, functions, control flow, closures needed by event handlers, components, properties and JSX. Full JavaScript and TypeScript compatibility is not an initial requirement. Define supported semantics explicitly, especially for numbers, objects, closures and asynchronous execution.

Evaluate reusing an existing TypeScript/TSX frontend before investing in a custom parser and type checker. A Rust compiler backend is a proposed direction, not a finalized dependency choice.

## Virtual machine

A typed register-based VM is the preferred design candidate because it can reduce instruction dispatches and support specialized numerical operations. Compare it against a simpler stack-based interpreter with actual benchmarks before locking in the instruction set.

Consider fixed-width instruction words (initially 32 bits), extended operands, constant-pool references, functions and native calls. Optional embedded numeric types (`i8`, `u8`, `i16`, `u16`, `i32`, `u32`, `f32`, `f64`) could enable specialized operations. Their overflow, conversion and arithmetic behavior must be defined; these types would be extensions to ordinary TypeScript rather than standard JavaScript runtime types.

Illustrative reactive bytecode (symbolic assembly, not a defined binary encoding):

```asm
CREATE_STATE S0, 0
CREATE_VIEW W0
CREATE_TEXT W1, W0
CREATE_TEXT W2, W0
CREATE_BUTTON W3, W0

BIND_STATE S0, W1, TEXT, FUNC_0
BIND_STATE S0, W2, TEXT, FUNC_1
BIND_EVENT W3, CLICK, FUNC_2

FUNC_2:
    LOAD_STATE R0, S0
    ADD_I32 R0, R0, 1
    STORE_STATE S0, R0
    RETURN
```

`STORE_STATE` would mark dependent bindings dirty and schedule their reevaluation. This illustrates the possibility of reactivity being a first-class runtime feature rather than an external JavaScript library. The binding expressions and remaining program sections are omitted for brevity.

### Runtime safety and memory management

- Version and verify bytecode before execution: validate operand types, instruction boundaries, jumps, resource references and register/stack bounds.
- Expose native resources through validated handles and capability-based APIs, not raw pointers.
- Enforce instruction budgets, memory quotas, execution time limits and bounded native calls; yield cooperatively to the scheduler.
- Design explicit ownership and cleanup for components, subscriptions, event handlers, closures and native resources.
- Consider arenas for short-lived allocations, but evaluate reference counting or tracing collection for longer-lived dynamic objects.
- Handle invalid bytecode, allocation failure and application faults without compromising native control tasks.
- Treat application packages as untrusted unless verified; production deployment should support integrity/authenticity checks and rollback.

## Reactive GUI framework

uVM should draw inspiration from React's component syntax, SolidJS's fine-grained reactivity and Svelte's compile-time optimizations, without requiring those frameworks at runtime.

The proposed model combines compile-time dependency analysis for statically known bindings with dynamic tracking for conditional expressions and dependencies that cannot be resolved statically. Batch and deduplicate updates, handle dependency cycles, and dispose subscriptions when their owning widgets are removed. Structural changes such as conditional branches and keyed lists need their own lifecycle and reconciliation rules.

### GUI features

| Initial scope | Later capabilities |
| --- | --- |
| View, Text, Button | Navigation and routing |
| Component properties and state | Animations and transitions |
| Touch and click events | Charts and richer input widgets |
| Basic flex layout and styles | Grid layouts and advanced styling |
| Conditional rendering | Reactive keyed lists and global stores |
| Basic fonts and images | Async/await, hot reload and debugger |

A full HTML/CSS engine, DOM and browser are explicitly outside the initial scope.

### Renderer abstraction

LVGL is the initial rendering backend candidate. The VM and reactive engine should be independent of its widget handles and implementation details so the same application can later run using other renderers.

Illustrative Rust interface:

```rust
trait Renderer {
    fn create_widget(&mut self, kind: WidgetType) -> WidgetId;
    fn set_text(&mut self, id: WidgetId, text: &str);
    fn set_style(&mut self, id: WidgetId, style: Style);
    fn append_child(&mut self, parent: WidgetId, child: WidgetId);
    fn remove_widget(&mut self, id: WidgetId);
    fn invalidate(&mut self, id: WidgetId);
}
```

Event delivery, error handling, resource ownership and lifecycle semantics must be specified in the actual interface. LVGL operations must obey its task ownership and locking requirements.

## ESP32-S3 integration

The ESP32-S3 is the first hardware target. It has two CPU cores running up to 240 MHz and 512 KiB of internal SRAM, of which only a portion is available to application code. An 8 MiB or 16 MiB PSRAM variant is preferred for GUI development; actual module capacity must be verified.

Keep latency-sensitive VM structures, stacks and native control buffers in internal SRAM where appropriate. Place large GUI resources, application heaps and framebuffers in PSRAM or flash where supported by the display driver and access pattern.

### Display memory

For an RGB565 full-screen framebuffer:

```text
Memory in bytes = width × height × 2 × number of framebuffers
```

| Resolution | Single buffer | Double buffer |
| --- | ---: | ---: |
| 320 × 240 | 150 KiB | 300 KiB |
| 480 × 320 | 300 KiB | 600 KiB |
| 480 × 480 | 450 KiB | 900 KiB |
| 800 × 480 | 750 KiB | 1,500 KiB |
| 1024 × 600 | 1,200 KiB | 2,400 KiB |

These are exact framebuffer sizes, not total runtime memory requirements. Partial draw buffers may reduce allocation on compatible displays; continuous RGB scanout may still require full framebuffers. Benchmark PSRAM bandwidth, DMA/cache contention, redraw latency and actual frame rate on the selected display hardware.

### Real-time control

Native firmware should own time-critical peripherals and control loops, such as motor control, encoder processing and PID. Application bytecode should interact with those services through bounded APIs and FreeRTOS queues rather than execute safety-critical control directly. VM and native tasks may be assigned to different cores where beneficial, but core pinning alone does not guarantee hard real-time performance.

## Application deployment

Proposed CLI workflow (not implemented):

```bash
uvm build app.tsx
uvm run app.uvm
uvm deploy app.uvm --target esp32s3
```

Use a dedicated flash partition or suitable filesystem for application packages. Start with USB/serial deployment and consider Wi-Fi or UART updates later. Support bytecode/runtime ABI compatibility checks, atomic activation and recovery from a failed application update before production use.

## Proposed repository structure

```text
uVM/
├── compiler/           # TSX frontend, IR, analysis, bytecode generation
├── runtime/            # VM, verification, memory, scheduler, reactivity
├── gui/                # Widgets, layouts, styles, renderer abstraction
├── platforms/
│   ├── desktop/        # Development simulator
│   └── esp32s3/        # ESP-IDF and LVGL integration
├── sdk/                # TypeScript declarations and native API definitions
├── tools/              # CLI, debugger, future VS Code extension
├── examples/           # Minimal apps and feature demonstrations
├── tests/              # Cross-subsystem and conformance tests
├── docs/               # Architecture, bytecode specification and decisions
└── README.md
```

Future platforms could include ESP32-P4, STM32, Linux, Windows and WebAssembly, subject to hardware resources and backend support. Portable application bytecode does not imply all hardware-specific capabilities exist on every target.

## Development roadmap

| Phase | Objective | Acceptance criteria |
| --- | --- | --- |
| 0 | Architecture | Define language subset, VM semantics, package format, state model and renderer contract; compare alternatives. |
| 1 | Desktop VM | Execute arithmetic, branches, functions and native calls; reject malformed bytecode; pass unit tests. |
| 2 | Reactive engine | A counter updates only dependent mock-renderer properties; batching, conditional dependencies and disposal are tested. |
| 3 | Compiler and GUI | Compile a minimal TSX counter into bytecode and run it end to end on a desktop simulator. |
| 4 | ESP32-S3 port | Deploy the same supported application package to real hardware with LVGL and touch input. |
| 5 | Profiling and expansion | Measure performance and memory, then extend features and deployment safely. |

Track internal SRAM and PSRAM peaks, firmware flash footprint, application package size, instruction throughput, event-to-visible-update latency, display frame rate and native task timing. No performance or hardware-support claims should be treated as verified until measured on the actual implementation.

## References and prior art

- [React](https://react.dev/) — component-based developer experience and JSX.
- [SolidJS](https://www.solidjs.com/) — fine-grained reactive dependency tracking.
- [Svelte](https://svelte.dev/) — compiler-driven UI optimization.
- [LVGL](https://lvgl.io/) — native embedded GUI framework.
- [ESP-IDF](https://docs.espressif.com/projects/esp-idf/en/latest/esp32s3/) — ESP32-S3 development framework.
- [Moddable SDK](https://www.moddable.com/) — embedded JavaScript execution and native GUI (Piu).
- [AssemblyScript](https://www.assemblyscript.org/) — statically typed TypeScript-like compilation.
- [QuickJS-NG](https://github.com/quickjs-ng/quickjs) and [WAMR](https://github.com/bytecodealliance/wasm-micro-runtime) — alternative runtime designs to evaluate.

## Development guidance for Codex and contributors

Treat this README as the initial project context. The confirmed goals are the project name **uVM**, TypeScript-to-bytecode execution on ESP32, and a React-like reactive native GUI. Other implementation details remain design proposals unless explicitly approved.

Before implementation:

1. Inspect the existing repository and identify any implemented functionality.
2. Independently evaluate this architecture, including compiler frontend options, custom bytecode versus WebAssembly or existing VMs, state semantics and rendering alternatives.
3. Document unresolved decisions and trade-offs, and propose a phased implementation plan with concrete tests. Do not silently finalize major architectural choices.
4. Establish a minimal end-to-end prototype before expanding the scope. Prefer tested functionality over dummy components or large nonfunctional skeletons.
5. Maintain architecture documents and an `AGENTS.md` file as decisions are approved. Distinguish implemented features, measured results and future plans.

The first demonstration should compile a small TSX counter application to bytecode, execute it on a desktop VM, update the appropriate native or mock GUI widgets in response to a click, and ultimately reproduce that behavior on an ESP32-S3.

## License

Not yet selected.
