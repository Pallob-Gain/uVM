#!/usr/bin/env node
// uVM prototype tooling. Project license not yet selected; see README.md.
import { mkdir, stat, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { dirname, resolve, basename, extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function help() {
	console.log(`uVM desktop prototype

  node tools/uvm.mjs build SOURCE.tsx [-o OUTPUT.uvm]
  node tools/uvm.mjs run PACKAGE.uvm [--headless] [--click WIDGET_ID ...]
                         [--budget INSTRUCTIONS] [--runtime EXECUTABLE]
                         [--smoke-test]

build compiles the supported TSX subset into verified-on-load binary bytecode.
run opens the native desktop simulator; --headless prints JSON snapshots.
--smoke-test runs a hidden native window test and closes automatically.
UVM_PYTHON selects the Python executable; UVM_RUNTIME selects a prebuilt VM.
Without UVM_RUNTIME/--runtime, run builds the Rust host with Cargo first.
`);
}

function parse(argv) {
	const [command, ...rest] = argv;
	if (!command || command === "--help" || command === "-h") return { command: "help" };
	if (command !== "build" && command !== "run") throw new Error(`Unknown command: ${command}`);
	const options = { command, clicks: [] };
	for (let i = 0; i < rest.length; i++) {
		const arg = rest[i];
		if (["-o", "--output", "--budget", "--runtime", "--click"].includes(arg)) {
			const value = rest[++i];
			if (!value || value.startsWith("--")) throw new Error(`Missing value for ${arg}`);
			if (arg === "--click") {
				if (!/^\d+$/.test(value) || Number(value) > 4095) throw new Error("Widget ID must be an integer from 0 to 4095");
				options.clicks.push(Number(value));
			} else if (arg === "--budget") {
				if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1 || Number(value) > 10000000) throw new Error("Budget must be an integer from 1 to 10000000");
				options.budget = Number(value);
			} else if (arg === "--runtime") options.runtime = resolve(value);
			else options.output = resolve(value);
		} else if (arg === "--headless") options.headless = true;
		else if (arg === "--smoke-test") options.smoke = true;
		else if (arg.startsWith("-")) throw new Error(`Unknown option: ${arg}`);
		else if (options.input) throw new Error(`Unexpected argument: ${arg}`);
		else options.input = resolve(arg);
	}
	if (!options.input) throw new Error(`${command} requires an input path`);
	if (command === "build" && (options.headless || options.smoke || options.clicks.length || options.runtime || options.budget)) throw new Error("Simulator options cannot be used with build");
	if (command === "run" && options.output) throw new Error("--output is only supported by build");
	if (options.clicks.length && !options.headless) throw new Error("--click requires --headless");
	if (options.headless && options.smoke) throw new Error("Use either --headless or --smoke-test");
	return options;
}

function checkedProcess(command, args, options = {}) {
	const result = spawnSync(command, args, { cwd: root, windowsHide: true, ...options });
	if (result.error) throw new Error(`Could not run ${command}: ${result.error.message}`);
	if (result.status !== 0) throw new Error(`${basename(command)} exited with ${result.status ?? result.signal}`);
	return result;
}

function runtimeExecutable(options) {
	if (options.runtime || process.env.UVM_RUNTIME) return options.runtime ?? resolve(process.env.UVM_RUNTIME);
	checkedProcess("cargo", ["build", "--quiet", "-p", "uvm-runtime"], { stdio: ["ignore", "inherit", "inherit"] });
	const target = process.env.CARGO_TARGET_DIR ? resolve(root, process.env.CARGO_TARGET_DIR) : join(root, "target");
	return join(target, "debug", process.platform === "win32" ? "uvm-runtime.exe" : "uvm-runtime");
}

function pythonExecutable() {
	const candidates = process.env.UVM_PYTHON ? [process.env.UVM_PYTHON] : process.platform === "win32" ? ["python", "python3"] : ["python3", "python"];
	for (const executable of candidates) {
		const probe = spawnSync(executable, ["-c", "import sys, tkinter; assert sys.version_info >= (3, 10)"], { windowsHide: true, timeout: 10000, encoding: "utf8" });
		if (!probe.error && probe.status === 0) return executable;
	}
	throw new Error("The native simulator requires Python 3.10+ with tkinter. Set UVM_PYTHON to its executable, or use --headless.");
}

async function main() {
	const options = parse(process.argv.slice(2));
	if (options.command === "help") return help();
	if (options.command === "build") {
		const { compileFile } = await import("../compiler/index.mjs");
		const binary = compileFile(options.input);
		const output = options.output ?? resolve("out", `${basename(options.input, extname(options.input))}.uvm`);
		if (output.toLowerCase() === options.input.toLowerCase()) throw new Error("Output must differ from source");
		await mkdir(dirname(output), { recursive: true });
		await writeFile(output, binary);
		console.log(`Compiled ${options.input}\n${output} (${binary.length} bytes)`);
		return;
	}
	const packageInfo = await stat(options.input); // Check without allocating an unbounded file buffer.
	if (!packageInfo.isFile() || packageInfo.size > 1024 * 1024) throw new Error("Package must be a regular file no larger than 1 MiB");
	const executable = runtimeExecutable(options);
	if (options.headless) {
		const args = [options.input, ...(options.budget ? ["--budget", String(options.budget)] : [])];
		const result = spawnSync(executable, args, { cwd: root, windowsHide: true, input: [...options.clicks.map(id => `click ${id}`), "quit", ""].join("\n"), encoding: "utf8", timeout: 30000, maxBuffer: 16 * 1024 * 1024 });
		if (result.stdout) process.stdout.write(result.stdout);
		if (result.stderr) process.stderr.write(result.stderr);
		if (result.error) throw new Error(result.error.message);
		if (result.status !== 0) throw new Error(`Runtime exited with ${result.status ?? result.signal}`);
		if (result.stdout.trim().split(/\r?\n/).some(line => JSON.parse(line).type === "error")) process.exitCode = 1;
		return;
	}
	const args = [join(root, "platforms", "desktop", "simulator.py"), "--runtime", executable, options.input];
	if (options.budget) args.push("--budget", String(options.budget));
	if (options.smoke) args.push("--smoke-test");
	checkedProcess(pythonExecutable(), args, { stdio: "inherit", ...(options.smoke ? { timeout: 30000 } : {}) });
}

main().catch(error => {
	console.error(`uVM: ${error.message}`);
	process.exitCode = 1;
});
