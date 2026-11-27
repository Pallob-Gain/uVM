# Native desktop simulator

The desktop simulator loads a compiled `.uvm` package into the Rust runtime and
renders its widget tree using Python's native Tk toolkit. Clicking a button sends
an event to Rust. Rust executes the handler bytecode, updates signals and bindings,
and returns property changes. The renderer changes existing native widgets in
place. No TypeScript or application expressions are evaluated by Python.

From the repository root:

```sh
cargo build --workspace
python platforms/desktop/simulator.py out/counter.uvm --runtime target/debug/uvm-runtime
```

On Windows the runtime path ends in `.exe`. The root CLI provides a shorter
`node tools/uvm.mjs run out/counter.uvm` command and selects the runtime path.

The right-hand inspector shows signal values and execution counters. **Reset
application** restores initial state and reconstructs the widget tree. Closing the
window sends `quit` and waits for the child runtime to exit; an unresponsive child
is terminated after a bounded grace period.

The transport accepts at most 64 Mi decoded JSON characters per response and
queues at most two responses. This allows the runtime's bounded strings to expand
through JSON escaping while keeping a fixed transport ceiling. The frontend
normally sends one command at a time. Invalid or oversized responses stop and
reap the runtime immediately; closing the window is not required for cleanup.

## Requirements

- Python 3.10+ with Tkinter, a graphical desktop, and a compiled Rust runtime.
- Official Windows Python distributions generally include Tk. On Linux, install
the distribution's Tkinter package and use a desktop session or virtual display.
- `--smoke-test` withdraws the window, invokes the first application button,
verifies retained native widget identity, checks reset behavior, then closes all
resources. It still requires a working Tk display. Its application must have a
first button that causes a text-property update, as the counter example does.

## Static styles

`View`, `Text`, and `Button` support `backgroundColor`, `color`, `fontSize`,
`padding`, `width`, and `height`. Sizes are pixels except `fontSize`, which is
currently interpreted as native Tk font points. Text color and font size inherit
from the containing View unless overridden. A View arranges children using
`flexDirection: "column" | "row"`, `gap`, `alignItems` (center, flex-start,
flex-end, stretch), and `justifyContent` (center, flex-start, flex-end).
Positive `flex` permits growth in the available Tk packing area. It is a boolean
growth hint in this prototype; proportional flex ratios are not implemented.
Container layout properties on a Text or Button are rejected.
The root View fills unspecified viewport dimensions; explicit root width or
height remains fixed in pixels and is centered in the available viewport.

This is an ordered native widget preview, not a CSS or LVGL layout implementation.
In particular, nested flexible containers, font metrics, button chrome, and
physical display dimensions can differ from a future LVGL backend. Unknown style
properties and invalid values are rejected. There is no simulated GPIO, touch
controller, hardware timing, or MCU memory accounting.
