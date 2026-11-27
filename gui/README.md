# Renderer boundary

The prototype renderer consumes verified widget records and text-property updates from the runtime. It does not execute application code. The current native implementation is [the desktop Tk renderer](../platforms/desktop/simulator.py); its layout semantics are described [here](../platforms/desktop/README.md).

## Widget model

- `View` owns an ordered list of child widgets.
- `Text` displays literal text.
- `Button` displays literal text and forwards a click using its stable widget ID.
- IDs are allocated by the compiler in parent-before-child order. A mounted tree has one root View.
- Styles are static validated data. Application-driven style updates and dynamic widget-tree changes are not implemented.

## Lifecycle and updates

On mount, create native widgets from the initial snapshot. Retain a mapping from each widget ID to its native widget. On a normal event reply, apply only the listed changed text properties to those objects. State values and metrics in the reply are diagnostic information, not expressions for the renderer to evaluate.

On whole-application reset, discard native objects and mount the fresh snapshot. Disposal releases all renderer-owned objects. An execution fault disables further events until reset; a transport failure closes the runtime process. Closing the desktop window reaps its runtime child.

The initial transport is [the JSON-line desktop protocol](../docs/spec/package-v1.md). A future in-process LVGL adapter can implement the same widget lifecycle without carrying this desktop diagnostic transport onto the device. The current implementation does not yet define a production Rust renderer trait or LVGL backend.
