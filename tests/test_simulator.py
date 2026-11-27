# uVM prototype. Project license not yet selected; see README.md.
"""Desktop renderer tests. Native tests require a Tk display and close it."""

import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import time
import tkinter as tk
import unittest
from unittest import mock


SOURCE = Path(__file__).resolve().parents[1] / "platforms" / "desktop" / "simulator.py"
SPEC = importlib.util.spec_from_file_location("uvm_simulator", SOURCE)
simulator = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(simulator)


class StyleTests(unittest.TestCase):
    def test_unknown_style_rejected(self):
        with self.assertRaises(simulator.SimulatorError):
            simulator.parse_style('{"position":"absolute"}')

    def test_invalid_numeric_and_enum_styles_rejected(self):
        for style in ({"gap": True}, {"width": -1}, {"fontSize": float("inf")}, {"alignItems": "banana"}):
            with self.subTest(style=style), self.assertRaises(simulator.SimulatorError):
                simulator.parse_style(json.dumps(style))

    def test_static_style_parses_without_evaluation(self):
        style = {"padding": 12, "gap": 8, "flexDirection": "column", "backgroundColor": "#101820"}
        self.assertEqual(simulator.parse_style(json.dumps(style)), style)


class RendererTests(unittest.TestCase):
    def setUp(self):
        try:
            self.root = tk.Tk()
        except tk.TclError as error:
            self.skipTest(f"No Tk display: {error}")
        self.root.withdraw()
        self.container = tk.Frame(self.root)
        self.clicks = []
        self.renderer = simulator.WidgetRenderer(self.container, self.clicks.append)
        self.records = [
            {"id": 0, "kind": "View", "parent": None, "text": "", "style": '{"padding":12,"gap":8,"alignItems":"center","justifyContent":"center"}'},
            {"id": 1, "kind": "Text", "parent": 0, "text": "Count: 0", "style": '{"fontSize":24}'},
            {"id": 2, "kind": "Button", "parent": 0, "text": "Increase", "style": '{"width":160,"height":40}'},
        ]

    def tearDown(self):
        if hasattr(self, "root"):
            self.root.destroy()

    def test_updates_keep_native_widget_identity(self):
        self.renderer.mount(self.records)
        before = dict(self.renderer.widgets)
        changed = [dict(record) for record in self.records]
        changed[1]["text"] = "Count: 1"
        self.renderer.update(changed, [{"id": 1, "property": "text", "value": "Count: 1"}])
        self.assertEqual(self.renderer.widgets, before)
        self.assertEqual(self.renderer.widgets[1].cget("text"), "Count: 1")
        self.renderer.widgets[2].invoke()
        self.assertEqual(self.clicks, [2])

    def test_unannounced_tree_change_rejected(self):
        self.renderer.mount(self.records)
        with self.assertRaises(simulator.SimulatorError):
            self.renderer.update(self.records[:-1], [])

    def test_clear_disposes_all_widgets(self):
        self.renderer.mount(self.records)
        previous = list(self.renderer.widgets.values())
        self.renderer.clear()
        self.assertEqual(self.renderer.widgets, {})
        self.assertEqual(self.container.winfo_children(), [])
        self.assertTrue(all(not widget.winfo_exists() for widget in previous))

    def test_view_text_styles_inherit_and_container_styles_are_rejected_on_leaves(self):
        self.records[0]["style"] = '{"color":"#123456","fontSize":20}'
        self.renderer.mount(self.records)
        self.assertEqual(self.renderer.widgets[1].cget("foreground"), "#123456")
        self.records[1]["style"] = '{"gap":10}'
        with self.assertRaises(simulator.SimulatorError):
            self.renderer.mount(self.records)

    def test_explicit_root_and_button_pixel_dimensions_are_honored(self):
        # A transparent mapped window lets Tk compute actual geometry without
        # showing a test window. Withdrawn widgets retain their initial 1x1 size.
        self.root.attributes("-alpha", 0.0)
        self.root.deiconify()
        self.root.geometry("600x500")
        self.container.configure(width=400, height=300)
        self.container.pack()
        self.container.pack_propagate(False)
        for style, expected in (
            ({"width": 240, "height": 180}, (240, 180)),
            ({"width": 240}, (240, 300)),
            ({"height": 180}, (400, 180)),
            ({}, (400, 300)),
        ):
            with self.subTest(style=style):
                self.records[0]["style"] = json.dumps(style)
                self.renderer.mount(self.records)
                self.root.update()
                root_view = self.renderer.widgets[0]
                button = self.renderer.widgets[2]
                self.assertEqual((root_view.winfo_width(), root_view.winfo_height()), expected)
                self.assertEqual((button.winfo_width(), button.winfo_height()), (160, 40))


class TransportTests(unittest.TestCase):
    def test_graceful_shutdown_closes_child(self):
        script = "import sys\nprint('{\"type\":\"snapshot\"}', flush=True)\nfor line in sys.stdin:\n    if line.strip() == 'quit':\n        break\n"
        child = simulator.RuntimeProcess([sys.executable, "-c", script])
        try:
            event, reply = child.events.get(timeout=5)
            self.assertEqual(event, "reply")
            self.assertEqual(reply["type"], "snapshot")
        finally:
            child.close()
        self.assertIsNotNone(child.process.poll())
        self.assertTrue(all(not reader.is_alive() for reader in child.readers))

    def test_unresponsive_child_is_terminated(self):
        child = simulator.RuntimeProcess([sys.executable, "-c", "import time; time.sleep(60)"])
        start = time.monotonic()
        child.close()
        self.assertLess(time.monotonic() - start, 5)
        self.assertIsNotNone(child.process.poll())


class FatalTransportTests(unittest.TestCase):
    def test_gui_reaps_child_after_invalid_or_oversized_response(self):
        try:
            probe = tk.Tk()
        except tk.TclError as error:
            self.skipTest(f"No Tk display: {error}")
        probe.update_idletasks()
        probe.destroy()
        for response in ("not JSON", '{"type":"snapshot","payload":"' + "x" * 200 + '"}'):
            with self.subTest(response=response[:30]), tempfile.TemporaryDirectory() as temporary:
                helper = Path(temporary) / "runtime_helper.py"
                helper.write_text(
                    "import time\nprint(" + repr(response) + ", flush=True)\ntime.sleep(60)\n",
                    encoding="utf-8",
                )
                root = tk.Tk()
                root.withdraw()
                with mock.patch.object(simulator, "MAX_PROTOCOL_LINE", 128):
                    app = simulator.Simulator(root, Path(sys.executable), helper)
                    try:
                        deadline = time.monotonic() + 5
                        while not app.transport.closing and time.monotonic() < deadline:
                            root.update()
                            time.sleep(0.01)
                        self.assertTrue(app.transport.closing, "Fatal response left the transport open")
                        self.assertIsNotNone(app.transport.process.poll(), "Fatal response left the child running")
                        self.assertTrue(all(not reader.is_alive() for reader in app.transport.readers))
                        self.assertEqual(app.exit_code, 1)
                        self.assertIn("protocol error", app.status.get())
                    finally:
                        app.close()


if __name__ == "__main__":
    unittest.main()
