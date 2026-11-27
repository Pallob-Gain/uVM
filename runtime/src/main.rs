// uVM prototype. Project license has not yet been selected.
use std::fs::File;
use std::io::{self, BufRead, Read, Write};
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

fn run() -> Result<(), String> {
    let mut arguments = std::env::args_os().skip(1);
    let package_path = arguments
        .next()
        .ok_or("usage: uvm-runtime PACKAGE [--budget N]")?;
    let mut budget = DEFAULT_BUDGET;
    if let Some(option) = arguments.next() {
        if option != "--budget" {
            return Err("expected --budget N".into());
        }
        budget = arguments
            .next()
            .and_then(|value| value.to_str().and_then(|value| value.parse().ok()))
            .filter(|value| *value > 0)
            .ok_or("budget must be a positive integer")?;
    }
    if arguments.next().is_some() {
        return Err("unexpected command-line arguments".into());
    }
    let file =
        File::open(&package_path).map_err(|error| format!("cannot open package: {error}"))?;
    if file.metadata().map_err(|error| error.to_string())?.len() > MAX_PACKAGE_BYTES as u64 {
        return Err("package exceeds 1 MiB".into());
    }
    let mut bytes = Vec::new();
    file.take((MAX_PACKAGE_BYTES + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    let package = Package::from_bytes(&bytes)?;
    let mut runtime = Runtime::new(package, budget)?;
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
    Ok(())
}

fn main() {
    if let Err(error) = run() {
        eprintln!("uvm-runtime: {error}");
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
}
