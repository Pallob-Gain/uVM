# uVM ESP32-S3 host

This platform links the portable Rust VM, optional LLVM application functions,
the shared LVGL renderer, and real ESP-IDF GPIO/UART/ST7789 drivers. The custom
N8R8 reference profile uses 8 MiB flash and 8 MiB octal PSRAM.

Build with `node tools/uvm.mjs firmware PACKAGE.uvm -o OUTPUT_DIRECTORY` after
compiling the package for `uvm-esp32s3-reference`. `--mode vm` selects bytecode
execution. The standalone Cargo workspace intentionally uses the Espressif
Xtensa toolchain, separately from host `cargo test --workspace`.

See [the firmware guide](../../docs/firmware-guide.md) for setup, wiring,
artifacts, flash resources, USB console commands, and native library integration.
No device is flashed by the build. No project license has been selected.
