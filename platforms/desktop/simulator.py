#!/usr/bin/env python3
"""uVM native desktop renderer. Project license not yet selected; see README.md.

Application behavior runs exclusively in the Rust runtime. This process renders
snapshot data and sends input commands; it does not evaluate application code.
"""

from __future__ import annotations

import argparse
from collections import deque
import json
import math
from pathlib import Path
import queue
import subprocess
import sys
import threading
import time
import tkinter as tk
from tkinter import ttk


# Decoded JSON characters, not bytes. A 4 MiB pool can expand sixfold when
# control characters are escaped. Bound the transport while allowing those
# snapshots and package metadata. Normally exactly one reply is outstanding.
MAX_PROTOCOL_LINE = 64 * 1024 * 1024
SUPPORTED_STYLES = {
    "flex", "flexDirection", "alignItems", "justifyContent", "backgroundColor",
    "color", "fontSize", "padding", "gap", "width", "height",
}
PALETTE = {
    "background": "#10151e", "panel": "#192230", "border": "#304055",
    "text": "#edf3fa", "muted": "#9badc2", "accent": "#62d4b2",
    "error": "#ffb2ad", "device": "#101820",
}


class SimulatorError(Exception):
    """A bounded renderer or runtime transport failure."""


def parse_style(encoded: str) -> dict:
    """Accept a constrained static style object, never executable expressions."""
    try:
        style = json.loads(encoded)
    except (TypeError, ValueError) as error:
        raise SimulatorError(f"Invalid widget style JSON: {error}") from error
    if not isinstance(style, dict):
        raise SimulatorError("Widget style must be a JSON object")
    unknown = set(style) - SUPPORTED_STYLES
    if unknown:
        raise SimulatorError(f"Unsupported style properties: {', '.join(sorted(unknown))}")
    for key in ("flex", "fontSize", "padding", "gap", "width", "height"):
        if key in style:
            value = style[key]
            if isinstance(value, bool) or not isinstance(value, (int, float)):
                raise SimulatorError(f"Style {key} must be a number")
            if not math.isfinite(value) or value < 0 or value > 4096:
                raise SimulatorError(f"Style {key} must be between 0 and 4096")
    for key in ("backgroundColor", "color"):
        if key in style and (not isinstance(style[key], str) or len(style[key]) > 64):
            raise SimulatorError(f"Style {key} must be a short color string")
    if style.get("flexDirection", "column") not in ("row", "column"):
        raise SimulatorError("flexDirection supports row or column")
    for key in ("alignItems", "justifyContent"):
        allowed = ("center", "flex-start", "flex-end")
        if key == "alignItems":
            allowed += ("stretch",)
        if style.get(key, "flex-start") not in allowed:
            raise SimulatorError(f"Unsupported {key}: {style[key]}")
    return style


class RuntimeProcess:
    """JSON-line adapter with bounded reads, hidden helper, and explicit cleanup."""

    def __init__(self, command: list[str]):
        self.events: queue.Queue = queue.Queue(maxsize=2)
        self.stderr: deque[str] = deque(maxlen=24)
        self.closing = False
        self.process = subprocess.Popen(
            command, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=subprocess.PIPE, text=True, encoding="utf-8", errors="strict",
            bufsize=1, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        self.readers = [
            threading.Thread(target=self._read_stdout, daemon=True),
            threading.Thread(target=self._read_stderr, daemon=True),
        ]
        for reader in self.readers:
            reader.start()

    def _post(self, event: tuple):
        while not self.closing:
            try:
                self.events.put(event, timeout=0.1)
                return
            except queue.Full:
                continue

    def _read_stdout(self):
        try:
            while not self.closing:
                line = self.process.stdout.readline(MAX_PROTOCOL_LINE + 1)
                if not line:
                    break
                if len(line) > MAX_PROTOCOL_LINE:
                    raise SimulatorError("Runtime response exceeds the simulator message limit")
                if not line.endswith("\n"):
                    raise SimulatorError("Runtime returned an incomplete JSON line")
                message = json.loads(line)
                if not isinstance(message, dict) or message.get("type") not in ("snapshot", "error"):
                    raise SimulatorError("Runtime returned an unknown message")
                self._post(("reply", message))
        except (OSError, ValueError, SimulatorError) as error:
            self._post(("transport_error", str(error)))
        finally:
            if not self.closing:
                self._post(("closed", self.process.wait()))

    def _read_stderr(self):
        try:
            while not self.closing:
                line = self.process.stderr.readline(4096)
                if not line:
                    break
                self.stderr.append(line.rstrip())
        except (OSError, UnicodeError):
            pass

    def send(self, command: str):
        if self.closing or self.process.poll() is not None:
            raise SimulatorError("The runtime process is no longer running")
        if len(command) > 128 or "\n" in command:
            raise SimulatorError("Invalid runtime command")
        try:
            self.process.stdin.write(command + "\n")
            self.process.stdin.flush()
        except (OSError, ValueError) as error:
            raise SimulatorError(f"Could not write to runtime: {error}") from error

    def close(self):
        if self.closing:
            return
        self.closing = True
        if self.process.poll() is None:
            try:
                self.process.stdin.write("quit\n")
                self.process.stdin.flush()
                self.process.stdin.close()
            except (OSError, ValueError):
                pass
            try:
                self.process.wait(timeout=1)
            except subprocess.TimeoutExpired:
                self.process.terminate()
                try:
                    self.process.wait(timeout=1)
                except subprocess.TimeoutExpired:
                    self.process.kill()
                    self.process.wait(timeout=1)
        for reader in self.readers:
            reader.join(timeout=0.25)
        for pipe in (self.process.stdin, self.process.stdout, self.process.stderr):
            if pipe and not pipe.closed:
                pipe.close()


class WidgetRenderer:
    """Retained native widgets; application updates never recreate the tree."""

    def __init__(self, container: tk.Frame, click):
        self.container = container
        self.click = click
        self.widgets: dict[int, tk.Widget] = {}
        self.records: dict[int, dict] = {}
        self.frames: list[tk.Frame] = []
        self.buttons: list[tk.Button] = []

    def clear(self):
        for widget in self.container.winfo_children():
            widget.destroy()
        self.widgets.clear()
        self.records.clear()
        self.frames.clear()
        self.buttons.clear()

    def mount(self, records: list[dict]):
        self.clear()
        if not records:
            return
        if len(records) > 4096:
            raise SimulatorError("Too many widgets for the simulator")
        children: dict[int, list[int]] = {}
        styles = {}
        for record in records:
            widget_id = record["id"]
            if widget_id in self.records:
                raise SimulatorError("Duplicate widget ID")
            if record["kind"] not in ("View", "Text", "Button"):
                raise SimulatorError("Unsupported widget kind")
            parent = record["parent"]
            if parent is not None and (parent not in self.records or self.records[parent]["kind"] != "View"):
                raise SimulatorError("Widget parent must be an earlier View")
            self.records[widget_id] = dict(record)
            styles[widget_id] = parse_style(record["style"])
            if parent is not None:
                children.setdefault(parent, []).append(widget_id)
        roots = [record["id"] for record in records if record["parent"] is None]
        if len(roots) != 1 or self.records[roots[0]]["kind"] != "View":
            raise SimulatorError("The widget tree needs exactly one root View")

        # Iterative construction avoids Python recursion on deeply nested packages.
        parents: dict[int, tk.Frame] = {}
        parent_styles: dict[int, dict] = {}
        inherited_fonts: dict[int, float] = {}
        inherited_colors: dict[int, str] = {}
        for record in records:
            widget_id, parent_id = record["id"], record["parent"]
            style = styles[widget_id]
            parent = self.container if parent_id is None else parents[parent_id]
            inherited = PALETTE["device"] if parent_id is None else parent.cget("background")
            background = style.get("backgroundColor", inherited)
            foreground = style.get("color", inherited_colors.get(parent_id, PALETTE["text"]))
            font_size = style.get("fontSize", inherited_fonts.get(parent_id, 16))
            if record["kind"] != "View":
                invalid = set(style) & {"gap", "flexDirection", "alignItems", "justifyContent"}
                if invalid:
                    raise SimulatorError(f"{record['kind']} cannot use container styles: {', '.join(sorted(invalid))}")
            for color in (background, foreground):
                try:
                    parent.winfo_rgb(color)
                except tk.TclError as error:
                    raise SimulatorError(f"Unsupported color {color!r}") from error
            padding = round(style.get("padding", 0))
            if record["kind"] == "View":
                widget = tk.Frame(parent, background=background, borderwidth=0)
                body = tk.Frame(widget, background=background, borderwidth=0)
                justify = style.get("justifyContent", "flex-start")
                horizontal = style.get("flexDirection", "column") == "row"
                growing_children = any(styles[child].get("flex", 0) > 0 for child in children.get(widget_id, []))
                anchor = {"center": "center", "flex-start": "nw", "flex-end": "se"}[justify]
                body.pack(
                    side="bottom" if justify == "flex-end" and not horizontal else "top",
                    expand=justify == "center" or growing_children, anchor=anchor,
                    fill="both" if growing_children else "x" if style.get("alignItems") == "stretch" and not horizontal else "none",
                    padx=padding, pady=padding,
                )
                parents[widget_id] = body
                parent_styles[widget_id] = style
                inherited_fonts[widget_id] = font_size
                inherited_colors[widget_id] = foreground
                self.frames.extend((widget, body))
            else:
                options = dict(
                    text=record["text"], background=background, foreground=foreground,
                    font=("Segoe UI", max(1, round(font_size))),
                    padx=padding, pady=padding, borderwidth=0,
                )
                if record["kind"] == "Text":
                    widget = tk.Label(parent, **options)
                else:
                    options["background"] = style.get("backgroundColor", "#284258")
                    widget = tk.Button(
                        parent, **options, command=lambda identifier=widget_id: self.click(identifier),
                        activebackground="#3c5d75", activeforeground=foreground,
                        relief="flat", cursor="hand2", highlightthickness=1,
                        highlightbackground="#42617a", takefocus=True,
                    )
                    self.buttons.append(widget)
            self.widgets[widget_id] = widget

            # Pixel dimensions are applied using an outer frame because Label and
            # Button width/height otherwise use character units in Tk.
            packed = widget
            if "width" in style or "height" in style:
                wrapper = tk.Frame(parent, background=background)
                widget.pack(in_=wrapper, fill="both", expand=True)
                widget.update_idletasks()
                wrapper.configure(
                    width=round(style.get("width", widget.winfo_reqwidth())),
                    height=round(style.get("height", widget.winfo_reqheight())),
                )
                wrapper.pack_propagate(False)
                self.frames.append(wrapper)
                packed = wrapper
            if parent_id is None:
                # The viewport owns unspecified dimensions; explicit root
                # dimensions stay in pixels and the result is centered.
                fill = "none" if "width" in style and "height" in style else "y" if "width" in style else "x" if "height" in style else "both"
                packed.pack(fill=fill, expand=True)
            else:
                layout = parent_styles[parent_id]
                row = layout.get("flexDirection", "column") == "row"
                align = layout.get("alignItems", "flex-start")
                anchor = {"center": "center", "flex-start": "nw", "flex-end": "se", "stretch": "center"}[align]
                gap = round(layout.get("gap", 0))
                siblings = children[parent_id]
                is_last = widget_id == siblings[-1]
                flexible = style.get("flex", 0) > 0
                packed.pack(
                    side="left" if row else "top", anchor=anchor,
                    expand=flexible,
                    fill="both" if flexible else ("y" if row else "x") if align == "stretch" else "none",
                    padx=(0, 0 if is_last else gap) if row else 0,
                    pady=0 if row else (0, 0 if is_last else gap),
                )

    def update(self, records: list[dict], updates: list[dict]):
        if [record["id"] for record in records] != list(self.widgets):
            raise SimulatorError("Unexpected widget-tree change outside reset")
        for record in records:
            old = self.records[record["id"]]
            if any(record[key] != old[key] for key in ("kind", "parent", "style")):
                raise SimulatorError("Unexpected widget metadata change outside reset")
        for update in updates:
            widget_id = update["id"]
            if widget_id not in self.widgets or update["property"] != "text":
                raise SimulatorError("Invalid widget property update")
            if self.records[widget_id]["kind"] not in ("Text", "Button"):
                raise SimulatorError("Text updates require a Text or Button")
            self.widgets[widget_id].configure(text=update["value"])
            self.records[widget_id]["text"] = update["value"]
        for record in records:
            if record["text"] != self.records[record["id"]]["text"]:
                raise SimulatorError("Snapshot text changed without a property update")

    def set_enabled(self, enabled: bool):
        for widget in self.buttons:
            widget.configure(state="normal" if enabled else "disabled")


class Simulator:
    def __init__(self, root: tk.Tk, runtime: Path, package: Path, *, smoke_test=False, budget=None):
        self.root = root
        self.smoke_test = smoke_test
        self.exit_code = 0
        self.closed = False
        self.pending = "mount"
        self.sent_at = time.monotonic()
        self.last_snapshot = None
        self.smoke_phase = "mount"
        self.smoke_identity = {}
        self.smoke_initial = None
        self.smoke_click = None
        self.transport = None
        self._build_window(package)
        if smoke_test:
            root.withdraw()
        root.protocol("WM_DELETE_WINDOW", self.close)
        command = [str(runtime), str(package)]
        if budget is not None:
            command += ["--budget", str(budget)]
        try:
            self.transport = RuntimeProcess(command)
        except OSError as error:
            self.fail(f"Unable to start runtime: {error}")
            return
        self.root.after(15, self.poll)

    def _build_window(self, package: Path):
        root = self.root
        root.title(f"uVM Simulator — {package.name}")
        root.geometry("1040x780")
        root.minsize(820, 640)
        root.configure(background=PALETTE["background"])
        style = ttk.Style(root)
        style.theme_use("clam")
        style.configure("Inspector.Treeview", background=PALETTE["panel"], foreground=PALETTE["text"], fieldbackground=PALETTE["panel"], borderwidth=0, rowheight=30)
        style.configure("Inspector.Treeview.Heading", background=PALETTE["border"], foreground=PALETTE["text"], relief="flat")
        top = tk.Frame(root, background=PALETTE["background"])
        top.pack(fill="x", padx=28, pady=(24, 18))
        tk.Label(top, text="uVM", font=("Segoe UI", 24, "bold"), background=PALETTE["background"], foreground=PALETTE["text"]).pack(side="left")
        tk.Label(top, text="DESKTOP SIMULATOR", font=("Segoe UI", 10), background=PALETTE["background"], foreground=PALETTE["accent"]).pack(side="left", padx=16, pady=(8, 0))
        self.reset_button = tk.Button(top, text="Reset application", command=lambda: self.command("reset"), background=PALETTE["border"], foreground=PALETTE["text"], activebackground="#425873", activeforeground=PALETTE["text"], relief="flat", padx=16, pady=8, state="disabled")
        self.reset_button.pack(side="right")
        content = tk.Frame(root, background=PALETTE["background"])
        content.pack(fill="both", expand=True, padx=28)
        device_panel = tk.Frame(content, background=PALETTE["background"])
        device_panel.pack(side="left", fill="both", expand=True, padx=(0, 24))
        tk.Label(device_panel, text=package.name, background=PALETTE["background"], foreground=PALETTE["muted"], font=("Segoe UI", 11), anchor="w").pack(fill="x", pady=(0, 10))
        bezel = tk.Frame(device_panel, background=PALETTE["border"], padx=8, pady=8)
        bezel.pack(fill="both", expand=True)
        viewport = tk.Frame(bezel, background=PALETTE["device"], width=480, height=560)
        viewport.pack(fill="both", expand=True)
        viewport.pack_propagate(False)
        self.renderer = WidgetRenderer(viewport, lambda identifier: self.command(f"click {identifier}"))
        inspector = tk.Frame(content, background=PALETTE["panel"], padx=18, pady=18, width=280)
        inspector.pack(side="right", fill="y")
        inspector.pack_propagate(False)
        tk.Label(inspector, text="Application state", background=PALETTE["panel"], foreground=PALETTE["text"], font=("Segoe UI", 14, "bold"), anchor="w").pack(fill="x", pady=(0, 12))
        self.state_tree = ttk.Treeview(inspector, columns=("name", "value"), show="headings", height=6, style="Inspector.Treeview")
        self.state_tree.heading("name", text="Signal")
        self.state_tree.heading("value", text="Value")
        self.state_tree.column("name", width=100, stretch=True)
        self.state_tree.column("value", width=110, stretch=True)
        self.state_tree.pack(fill="x")
        tk.Label(inspector, text="Last execution", background=PALETTE["panel"], foreground=PALETTE["text"], font=("Segoe UI", 14, "bold"), anchor="w").pack(fill="x", pady=(24, 12))
        self.metrics = tk.StringVar(value="Waiting for package…")
        tk.Label(inspector, textvariable=self.metrics, background=PALETTE["panel"], foreground=PALETTE["muted"], font=("Segoe UI", 11), anchor="nw", justify="left", wraplength=235).pack(fill="x")
        tk.Label(inspector, text="Rust executes the compiled package.\nNative Tk widgets display its output.\n\nHardware timing and LVGL layout are not simulated.", background=PALETTE["panel"], foreground=PALETTE["muted"], font=("Segoe UI", 10), anchor="sw", justify="left", wraplength=235).pack(fill="both", expand=True, pady=(24, 0))
        self.status = tk.StringVar(value="Loading and verifying package…")
        self.status_label = tk.Label(root, textvariable=self.status, background=PALETTE["background"], foreground=PALETTE["muted"], font=("Segoe UI", 10), anchor="w", justify="left", wraplength=970)
        self.status_label.pack(fill="x", padx=28, pady=18)

    def command(self, command: str):
        if self.closed or self.pending is not None:
            return
        try:
            self.transport.send(command)
        except SimulatorError as error:
            self.fail(str(error))
            return
        self.pending = command
        self.sent_at = time.monotonic()
        self.renderer.set_enabled(False)
        self.reset_button.configure(state="disabled")
        self.status.set("Running…" if command.startswith("click") else "Resetting application…")

    def poll(self):
        if self.closed:
            return
        try:
            for _ in range(64):
                try:
                    event, payload = self.transport.events.get_nowait()
                except queue.Empty:
                    break
                if event == "reply":
                    self.accept(payload)
                elif event == "transport_error":
                    self.fail(f"Runtime protocol error: {payload}")
                    # The reader may have stopped while the child is still
                    # writing a rejected line. Reap it now instead of leaving
                    # a blocked helper until the user closes the window.
                    self.transport.close()
                elif event == "closed" and not self.closed:
                    detail = "\n".join(self.transport.stderr).strip()
                    self.fail(f"Runtime exited with status {payload}. {detail}".strip())
                if self.closed:
                    return
            if self.pending and time.monotonic() - self.sent_at > 15:
                self.fail("Runtime did not reply within 15 seconds. Close the simulator and inspect the package/runtime.")
                self.transport.close()
        except (SimulatorError, tk.TclError, KeyError, TypeError, ValueError) as error:
            self.fail(f"Could not render runtime output: {error}")
        if not self.closed:
            self.root.after(15, self.poll)

    def accept(self, snapshot: dict):
        operation = self.pending
        self.pending = None
        if snapshot["type"] == "error":
            self.fail(snapshot.get("message", "Unknown runtime error"), recoverable=True)
            return
        records = snapshot["widgets"]
        if operation in ("mount", "reset") or snapshot.get("disposed"):
            self.renderer.mount(records)
        else:
            self.renderer.update(records, snapshot["updates"])
        self.last_snapshot = snapshot
        self.renderer.set_enabled(True)
        self.reset_button.configure(state="normal")
        self.state_tree.delete(*self.state_tree.get_children())
        for state in snapshot["states"]:
            self.state_tree.insert("", "end", values=(state["name"], json.dumps(state["value"], ensure_ascii=False)))
        metrics = snapshot["metrics"]
        self.metrics.set(
            f"{metrics['instructions']:,} instructions\n"
            f"{metrics['bindingsEvaluated']:,} bindings evaluated\n"
            f"{len(snapshot['updates']):,} properties updated\n"
            f"{metrics['subscriptions']:,} subscriptions\n"
            f"{metrics['widgetCount']:,} live widgets"
        )
        self.status_label.configure(foreground=PALETTE["accent"])
        self.status.set("Package running locally · Click the application buttons to interact")
        if self.smoke_test:
            self._advance_smoke(snapshot)

    def _advance_smoke(self, snapshot: dict):
        if self.smoke_phase == "mount":
            self.smoke_initial = snapshot
            self.smoke_identity = {key: str(value) for key, value in self.renderer.widgets.items()}
            buttons = [record for record in snapshot["widgets"] if record["kind"] == "Button"]
            if not buttons:
                raise SimulatorError("GUI smoke test requires an application Button")
            self.smoke_phase = "click"
            self.root.after_idle(self.renderer.widgets[buttons[0]["id"]].invoke)
        elif self.smoke_phase == "click":
            current = {key: str(value) for key, value in self.renderer.widgets.items()}
            if current != self.smoke_identity:
                raise SimulatorError("A reactive update recreated native widgets")
            self.smoke_click = snapshot
            if not snapshot["updates"]:
                raise SimulatorError("The first Button did not produce a reactive property update")
            self.smoke_phase = "reset"
            self.root.after_idle(lambda: self.command("reset"))
        elif self.smoke_phase == "reset":
            if snapshot["states"] != self.smoke_initial["states"]:
                raise SimulatorError("Reset did not restore initial state")
            if snapshot["widgets"] != self.smoke_initial["widgets"]:
                raise SimulatorError("Reset did not restore initial widgets")
            if snapshot["metrics"]["subscriptions"] != self.smoke_initial["metrics"]["subscriptions"]:
                raise SimulatorError("Reset accumulated subscriptions")
            result = {
                "type": "gui-smoke-test", "ok": True,
                "widgets": len(snapshot["widgets"]),
                "clickUpdates": len(self.smoke_click["updates"]),
                "bindingsEvaluated": self.smoke_click["metrics"]["bindingsEvaluated"],
                "widgetIdentityPreserved": True, "resetVerified": True,
            }
            print(json.dumps(result), flush=True)
            self.close()

    def fail(self, message: str, *, recoverable=False):
        self.pending = None
        self.exit_code = 1
        self.status.set(message)
        self.status_label.configure(foreground=PALETTE["error"])
        self.renderer.set_enabled(False)
        self.reset_button.configure(state="normal" if recoverable else "disabled")
        print(message, file=sys.stderr, flush=True)
        if self.smoke_test:
            self.root.after_idle(self.close)

    def close(self):
        if self.closed:
            return
        self.closed = True
        if self.transport:
            self.transport.close()
        # Cancel timer/idle scripts before destroying their Python commands.
        # This also permits repeated simulator instances in one Tk test process.
        for callback in self.root.tk.call("after", "info"):
            self.root.after_cancel(callback)
        self.root.destroy()


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Run a compiled uVM package in a native desktop simulator")
    parser.add_argument("package", type=Path, help="Compiled .uvm application package")
    parser.add_argument("--runtime", type=Path, required=True, help="Path to the compiled Rust uvm-runtime executable")
    parser.add_argument("--budget", type=int, help="Instruction budget per runtime command")
    parser.add_argument("--smoke-test", action="store_true", help="Run a hidden native-widget click/reset lifecycle test and exit")
    args = parser.parse_args(argv)
    if not args.package.is_file():
        parser.error(f"Package does not exist: {args.package}")
    if not args.runtime.is_file():
        parser.error(f"Runtime does not exist: {args.runtime}; run cargo build --workspace")
    if args.budget is not None and args.budget <= 0:
        parser.error("--budget must be a positive integer")
    try:
        root = tk.Tk()
    except tk.TclError as error:
        print(f"Cannot open a native Tk window: {error}. Use the headless runtime on systems without a desktop.", file=sys.stderr)
        return 1
    app = Simulator(root, args.runtime.resolve(), args.package.resolve(), smoke_test=args.smoke_test, budget=args.budget)
    try:
        root.mainloop()
    except KeyboardInterrupt:
        app.close()
    finally:
        if not app.closed:
            app.close()
    return app.exit_code


if __name__ == "__main__":
    raise SystemExit(main())
