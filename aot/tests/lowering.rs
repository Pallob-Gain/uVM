// uVM AOT validation and LLVM syntax checks. Project license not yet selected.
use std::path::PathBuf;
use std::process::Command;
use uvm_aot::{
    emit_host, emit_llvm,
    ir::{Operation, Program},
};
use uvm_runtime::aot::{self, Function, Handler, Instruction};

fn source(code: &[(u8, usize, usize, usize)]) -> aot::Program {
    aot::Program {
        abi_version: aot::ABI_VERSION,
        fingerprint: 0x1234,
        functions: vec![Function {
            name: "fixture".into(),
            registers: 4,
            code: code
                .iter()
                .map(|&(opcode, a, b, c)| Instruction { opcode, a, b, c })
                .collect(),
            handlers: vec![],
            handler_at: vec![None; code.len()],
        }],
    }
}

#[test]
fn invalid_ir_cannot_reach_the_native_backend() {
    assert!(Program::lower(source(&[(255, 0, 0, 0)]))
        .unwrap_err()
        .contains("opcode"));
    assert!(Program::lower(source(&[(14, 0, 0, 1)]))
        .unwrap_err()
        .contains("branch target"));
    assert!(Program::lower(source(&[(33, 0, 1, 0)]))
        .unwrap_err()
        .contains("call target"));
    assert!(Program::lower(source(&[(16, 4, 0, 0)]))
        .unwrap_err()
        .contains("operand"));
    let mut wrong_abi = source(&[(16, 0, 0, 0)]);
    wrong_abi.abi_version += 1;
    assert!(Program::lower(wrong_abi).unwrap_err().contains("ABI"));
    let mut wrong_handler = source(&[(27, 0, 0, 0)]);
    wrong_handler.functions[0].handler_at[0] = Some(0);
    assert!(Program::lower(wrong_handler)
        .unwrap_err()
        .contains("handler index"));
}

#[test]
fn lowering_retains_exception_edges_and_original_instruction_positions() {
    let mut input = source(&[(33, 0, 0, 0), (27, 1, 0, 0), (16, 2, 0, 0)]);
    input.functions[0].handlers.push(Handler {
        start: 0,
        end: 2,
        catch_pc: 2,
        register: 2,
    });
    input.functions[0].handler_at = vec![Some(0), Some(0), None];
    let output = Program::lower(input).unwrap();
    assert_eq!(
        output.functions[0].blocks[0].operation,
        Operation::Call {
            target: 0,
            destination: 0,
            arguments: 0
        }
    );
    assert_eq!(
        output.functions[0].blocks[1].operation,
        Operation::Throw { register: 1 }
    );
    for (pc, block) in output.functions[0].blocks.iter().enumerate() {
        assert_eq!(block.pc, pc);
        if pc < 2 {
            let catch = block.catch.unwrap();
            assert_eq!((catch.block, catch.register), (2, 2));
        } else {
            assert!(block.catch.is_none());
        }
    }
}

#[test]
fn target_and_generated_host_paths_cannot_inject_source() {
    let program = Program::lower(source(&[(16, 0, 0, 0)])).unwrap();
    for triple in ["", "x86_64\"\ndefine", "x86_64 pc", "x86_64/unknown", "λ"] {
        assert!(emit_llvm(&program, triple).is_err());
    }
    let text = emit_host(
        &program,
        std::path::Path::new("C:\\path with spaces\\file\".uvm"),
        std::path::Path::new("host.rs"),
    )
    .unwrap();
    assert!(text.contains("include_bytes!(\"C:\\\\path with spaces\\\\file\\\".uvm\")"));
    assert!(text.contains("Package::from_reader"));
}

#[test]
fn public_edited_ir_is_rechecked_before_either_output_is_emitted() {
    let original = Program::lower(source(&[(0, 0, 0, 0), (16, 0, 0, 0)])).unwrap();
    let check = |program: &Program| {
        assert!(emit_llvm(program, "x86_64-pc-windows-msvc").is_err());
        assert!(emit_host(
            program,
            std::path::Path::new("input.uvm"),
            std::path::Path::new("host.rs")
        )
        .is_err());
    };
    let mut program = original.clone();
    program.functions[0].blocks[0].pc = usize::MAX;
    check(&program);
    let mut program = original.clone();
    program.functions[0].blocks[0].operation = Operation::Branch {
        register: 0,
        when_false: usize::MAX,
    };
    check(&program);
    let mut program = original.clone();
    program.functions[0].blocks[0].operation = Operation::Call {
        target: 0,
        destination: 0,
        arguments: usize::MAX,
    };
    check(&program);
    let mut program = original.clone();
    program.functions[0].blocks[0].operation = Operation::Value {
        opcode: 14,
        a: 0,
        b: 0,
        c: 0,
    };
    check(&program);
    let mut program = original.clone();
    program.functions[0].blocks[1].operation = Operation::Value {
        opcode: 0,
        a: 0,
        b: 0,
        c: 0,
    };
    check(&program);
    let mut program = original;
    program.functions[0].blocks.clear();
    check(&program);
}

#[test]
fn aggregate_instruction_limit_applies_to_public_views() {
    let mut program = source(&[(14, 0, 0, 0)]);
    program.functions[0].code = vec![
        Instruction {
            opcode: 14,
            a: 0,
            b: 0,
            c: 0
        };
        65536
    ];
    program.functions[0].handler_at = vec![None; 65536];
    program.functions.push(program.functions[0].clone());
    program
        .functions
        .push(source(&[(16, 0, 0, 0)]).functions.remove(0));
    assert!(Program::lower(program)
        .unwrap_err()
        .contains("executable package limit"));
}

/// This test is enabled by the same pinned toolchain used by the CLI. Running
/// LLVM's parser and verifier catches malformed SSA, duplicate labels, and
/// invalid control flow rather than asserting only on generated text fragments.
#[test]
fn llvm_verifies_all_opcode_lowerings_and_exception_paths() {
    let Some(clang) = std::env::var_os("UVM_CLANG") else {
        return;
    };
    let operations: Vec<_> = (0..=35).map(|opcode| (opcode, 0, 0, 0)).collect();
    let mut input = source(&operations);
    input.functions[0].handlers.push(Handler {
        start: 0,
        end: 35,
        catch_pc: 16,
        register: 0,
    });
    input.functions[0].handler_at = vec![Some(0); 36];
    input.functions[0].handler_at[35] = None;
    let program = Program::lower(input).unwrap();
    let triple = if cfg!(windows) {
        "x86_64-pc-windows-msvc"
    } else if cfg!(target_os = "macos") {
        if cfg!(target_arch = "aarch64") {
            "aarch64-apple-darwin"
        } else {
            "x86_64-apple-darwin"
        }
    } else if cfg!(target_arch = "aarch64") {
        "aarch64-unknown-linux-gnu"
    } else {
        "x86_64-unknown-linux-gnu"
    };
    let directory: PathBuf =
        std::env::temp_dir().join(format!("uvm-aot-llvm-test-{}", std::process::id()));
    std::fs::create_dir_all(&directory).unwrap();
    let source = directory.join("all-operations.ll");
    let object = directory.join(if cfg!(windows) {
        "all-operations.obj"
    } else {
        "all-operations.o"
    });
    std::fs::write(&source, emit_llvm(&program, triple).unwrap()).unwrap();
    let output = Command::new(clang)
        .args(["-c", "-x", "ir", "-O2"])
        .arg(&source)
        .arg("-o")
        .arg(&object)
        .output()
        .unwrap();
    // Delete only this test's named files; leave the directory for parallel tests.
    let _ = std::fs::remove_file(&source);
    let _ = std::fs::remove_file(&object);
    assert!(
        output.status.success(),
        "LLVM rejected the module:\n{}",
        String::from_utf8_lossy(&output.stderr)
    );
}
