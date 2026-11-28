// uVM shared interpreter/AOT command-line host. Project license not yet selected.
// Filesystem and process I/O belong to the host, not the execution core.
use std::ffi::OsString;
use std::fs::File;
use std::io::{self, BufRead, BufReader, Write};
use std::time::Instant;
#[path = "asset_files.rs"]
mod asset_files;
use uvm_runtime::{error_json, Package, Runtime, DEFAULT_BUDGET, MAX_PACKAGE_BYTES};

const MAX_COMMAND_BYTES: usize = 1024;

// Consume overlong lines without retaining them or interpreting their suffix.
fn command_line(reader: &mut impl BufRead) -> io::Result<Option<Result<String, &'static str>>> {
    let mut bytes = Vec::new();
    let mut too_long = false;
    loop {
        let buffer = reader.fill_buf()?;
        if buffer.is_empty() {
            if bytes.is_empty() && !too_long {
                return Ok(None);
            }
            break;
        }
        let newline = buffer.iter().position(|byte| *byte == b'\n');
        let consumed = newline.map_or(buffer.len(), |index| index + 1);
        if !too_long {
            if bytes.len() + consumed > MAX_COMMAND_BYTES {
                too_long = true;
                bytes.clear();
            } else {
                bytes.extend_from_slice(&buffer[..consumed]);
            }
        }
        reader.consume(consumed);
        if newline.is_some() {
            break;
        }
    }
    if too_long {
        return Ok(Some(Err("command line exceeds 1024 bytes")));
    }
    Ok(Some(
        String::from_utf8(bytes).map_err(|_| "command must be UTF-8"),
    ))
}

struct Options {
    budget: u64,
    inspect: bool,
    iterations: Option<usize>,
    warmup: usize,
    command: String,
}

fn options(mut arguments: impl Iterator<Item = OsString>) -> Result<Options, String> {
    let mut budget = DEFAULT_BUDGET;
    let mut inspect = false;
    let mut iterations = None;
    let mut warmup = 10;
    let mut command = "reset".to_string();
    let mut seen = std::collections::HashSet::new();
    while let Some(option) = arguments.next() {
        let option = option.to_str().ok_or("option must be UTF-8")?;
        if !seen.insert(option.to_owned()) {
            return Err("unexpected or duplicate command-line option".into());
        }
        if option == "--inspect" {
            inspect = true;
        } else if option == "--budget" {
            budget = arguments
                .next()
                .and_then(|value| value.to_str().and_then(|value| value.parse().ok()))
                .filter(|value| *value > 0)
                .ok_or("budget must be a positive integer")?;
        } else if option == "--benchmark" || option == "--warmup" {
            let number: usize = arguments
                .next()
                .and_then(|value| value.to_str().and_then(|value| value.parse().ok()))
                .ok_or("benchmark iterations and warmup must be integers")?;
            if option == "--benchmark" && (1..=1_000_000).contains(&number) {
                iterations = Some(number);
            } else if option == "--warmup" && number <= 10_000 {
                warmup = number;
            } else {
                return Err(
                    "benchmark iterations must be 1..1000000; warmup must be 0..10000".into(),
                );
            }
        } else if option == "--command" {
            command = arguments
                .next()
                .and_then(|value| value.into_string().ok())
                .ok_or("missing benchmark command")?;
            let click = command.strip_prefix("click ").is_some_and(|id| {
                !id.is_empty()
                    && id.bytes().all(|byte| byte.is_ascii_digit())
                    && id.parse::<usize>().is_ok_and(|id| id < 4096)
            });
            if command != "reset" && !click {
                return Err("benchmark command must be reset or click WIDGET_ID".into());
            }
        } else {
            return Err("unexpected or duplicate command-line option".into());
        }
    }
    if inspect && iterations.is_some() {
        return Err("--inspect cannot be combined with --benchmark".into());
    }
    if iterations.is_none() && (seen.contains("--warmup") || seen.contains("--command")) {
        return Err("--warmup and --command require --benchmark".into());
    }
    Ok(Options {
        budget,
        inspect,
        iterations,
        warmup,
        command,
    })
}

fn run_file() -> Result<bool, String> {
    let mut arguments = std::env::args_os().skip(1);
    let package_path = arguments
        .next()
        .ok_or("usage: uvm-runtime PACKAGE [--budget N] [--inspect] [--benchmark N]")?;
    let options = options(arguments)?;
    let metadata = std::fs::metadata(&package_path).map_err(|error| error.to_string())?;
    if !metadata.is_file() || metadata.len() > MAX_PACKAGE_BYTES as u64 {
        return Err("package must be a regular file no larger than 8 MiB".into());
    }
    let file =
        File::open(&package_path).map_err(|error| format!("cannot open package: {error}"))?;
    let metadata = file.metadata().map_err(|error| error.to_string())?;
    if !metadata.is_file() || metadata.len() > MAX_PACKAGE_BYTES as u64 {
        return Err("package must be a regular file no larger than 8 MiB".into());
    }
    let mut package = Package::from_reader(BufReader::new(file))?;
    package.set_asset_source(Box::new(asset_files::AssetFiles::new(
        std::path::Path::new(&package_path),
    )?));
    if options.inspect {
        let stdout = io::stdout();
        let mut output = stdout.lock();
        writeln!(output, "{}", package.description_json()).map_err(|error| error.to_string())?;
        output.flush().map_err(|error| error.to_string())?;
        return Ok(false);
    }
    execute(
        Runtime::new(package, options.budget)?,
        &options,
        "interpreter",
    )
}

fn execute(mut runtime: Runtime, options: &Options, backend: &str) -> Result<bool, String> {
    if let Some(iterations) = options.iterations {
        if runtime.is_faulted() {
            return Err(format!(
                "benchmark startup faulted: {}",
                runtime.snapshot_json()?
            ));
        }
        for _ in 0..options.warmup {
            runtime.benchmark_command(&options.command)?;
        }
        let start = Instant::now();
        let mut instructions = 0u64;
        for _ in 0..iterations {
            runtime.benchmark_command(&options.command)?;
            instructions = instructions
                .checked_add(runtime.instruction_count())
                .ok_or("benchmark instruction count overflow")?;
            std::hint::black_box(&runtime);
        }
        let elapsed = start.elapsed().as_nanos();
        // Loading, warmup, snapshot serialization and output are outside the timed region.
        let snapshot = runtime.snapshot_json()?;
        println!("{{\"type\":\"benchmark\",\"backend\":\"{backend}\",\"iterations\":{iterations},\"warmup\":{},\"elapsedNs\":{elapsed},\"nsPerIteration\":{},\"instructions\":{instructions},\"snapshot\":{snapshot}}}", options.warmup, elapsed as f64 / iterations as f64);
        return Ok(false);
    }
    let stdin = io::stdin();
    let mut input = stdin.lock();
    let stdout = io::stdout();
    let mut output = stdout.lock();
    writeln!(output, "{}", runtime.snapshot_json()?).map_err(|error| error.to_string())?;
    output.flush().map_err(|error| error.to_string())?;
    while let Some(line) = command_line(&mut input).map_err(|error| error.to_string())? {
        let reply = match line {
            Ok(command) => match runtime.command(&command) {
                Some(reply) => reply,
                None => break,
            },
            Err(error) => error_json(error),
        };
        writeln!(output, "{reply}").map_err(|error| error.to_string())?;
        output.flush().map_err(|error| error.to_string())?;
    }
    Ok(runtime.is_faulted())
}

fn finish(result: Result<bool, String>) {
    match result {
        Ok(false) => {}
        Ok(true) => std::process::exit(1),
        Err(error) => {
            eprintln!("uvm-runtime: {error}");
            std::process::exit(1);
        }
    }
}

#[allow(dead_code)] // Compiled into interpreter and generated AOT hosts.
pub fn file_main() {
    finish(run_file());
}

#[allow(dead_code)]
pub fn embedded_main(
    factory: fn() -> Result<(Package, uvm_runtime::aot::CompiledProgram), String>,
) {
    finish((|| {
        let options = options(std::env::args_os().skip(1))?;
        let (mut package, compiled) = factory()?;
        let executable = std::env::current_exe().map_err(|error| error.to_string())?;
        package.set_asset_source(Box::new(asset_files::AssetFiles::new(&executable)?));
        if options.inspect {
            println!("{}", package.description_json());
            return Ok(false);
        }
        execute(
            Runtime::new_aot(package, options.budget, compiled)?,
            &options,
            "llvm-aot",
        )
    })());
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn benchmark_options_are_bounded_and_unambiguous() {
        let parse = |args: &[&str]| options(args.iter().map(OsString::from));
        assert!(parse(&["--benchmark", "0"]).is_err());
        assert!(parse(&["--benchmark", "1000001"]).is_err());
        assert!(parse(&["--command", "reset"]).is_err());
        assert!(parse(&["--benchmark", "1", "--command", "quit"]).is_err());
        assert!(parse(&["--inspect", "--benchmark", "1"]).is_err());
        assert!(parse(&["--budget", "1", "--budget", "2"]).is_err());
        assert!(parse(&["--benchmark", "2", "--command", "click 3", "--warmup", "0"]).is_ok());
    }

    #[test]
    fn bounded_command_reader_drains_invalid_lines() {
        let mut input = vec![b'x'; MAX_COMMAND_BYTES + 10];
        input.extend_from_slice(b"\nsnapshot\n");
        let mut cursor = io::Cursor::new(input);
        assert!(command_line(&mut cursor).unwrap().unwrap().is_err());
        assert_eq!(
            command_line(&mut cursor).unwrap().unwrap().unwrap(),
            "snapshot\n"
        );
        assert!(command_line(&mut cursor).unwrap().is_none());
    }

    #[test]
    fn command_reader_rejects_invalid_utf8_and_accepts_eof_line() {
        let mut cursor = io::Cursor::new(b"\xff\nsnapshot");
        assert!(command_line(&mut cursor).unwrap().unwrap().is_err());
        assert_eq!(
            command_line(&mut cursor).unwrap().unwrap().unwrap(),
            "snapshot"
        );
        assert!(command_line(&mut cursor).unwrap().is_none());
    }

    #[test]
    fn maximum_serial_chunk_fits_existing_command_bound() {
        let command = format!(
            "serial 2 {}\n",
            "ff".repeat(uvm_runtime::MAX_SERIAL_CHUNK_BYTES)
        );
        assert!(command.len() <= MAX_COMMAND_BYTES);
        let mut cursor = io::Cursor::new(command.as_bytes());
        assert_eq!(
            command_line(&mut cursor).unwrap().unwrap().unwrap(),
            command
        );
        assert!(command_line(&mut cursor).unwrap().is_none());
    }
}
