// uVM prototype. Project license has not yet been selected.
//! Verified scalar bytecode, bounded execution, and renderer-independent reactivity.

use std::collections::VecDeque;
use std::fmt::Write;

pub const MAX_PACKAGE_BYTES: usize = 1024 * 1024;
pub const MAX_STRING_BYTES: usize = 65536;
pub const MAX_STRING_STORAGE_BYTES: usize = 4 * 1024 * 1024;
pub const DEFAULT_BUDGET: u64 = 100000;
type Result<T> = std::result::Result<T, String>;

#[derive(Clone, Debug, PartialEq)]
enum Value {
    Null,
    Number(f64),
    Bool(bool),
    String(String),
}

impl Value {
    fn string_bytes(&self) -> usize {
        match self {
            Self::String(value) => value.len(),
            _ => 0,
        }
    }
    fn same_type(&self, other: &Self) -> bool {
        std::mem::discriminant(self) == std::mem::discriminant(other)
    }

    // State changes use SameValue semantics: signed zeros are observable through
    // arithmetic, while writing NaN repeatedly should not dirty subscriptions.
    // Instruction EQ continues to use strict scalar equality via PartialEq.
    fn same_value(&self, other: &Self) -> bool {
        match (self, other) {
            (Self::Number(left), Self::Number(right)) => {
                (left.is_nan() && right.is_nan()) || left.to_bits() == right.to_bits()
            }
            _ => self == other,
        }
    }

    fn display(&self) -> String {
        match self {
            Self::Null => "null".into(),
            Self::Bool(value) => value.to_string(),
            Self::String(value) => value.clone(),
            Self::Number(value) if value.is_nan() => "NaN".into(),
            Self::Number(value) if *value == f64::INFINITY => "Infinity".into(),
            Self::Number(value) if *value == f64::NEG_INFINITY => "-Infinity".into(),
            Self::Number(value) if *value == 0.0 => "0".into(),
            Self::Number(value) => value.to_string(),
        }
    }

    fn number(&self) -> Result<f64> {
        if let Self::Number(value) = self {
            Ok(*value)
        } else {
            Err("expected a number".into())
        }
    }

    fn boolean(&self) -> Result<bool> {
        if let Self::Bool(value) = self {
            Ok(*value)
        } else {
            Err("expected a boolean".into())
        }
    }

    fn json(&self, output: &mut String) {
        match self {
            Self::Null => output.push_str("null"),
            Self::Bool(value) => output.push_str(if *value { "true" } else { "false" }),
            Self::Number(value) if value.is_finite() => {
                let _ = write!(output, "{value}");
            }
            _ => json_string(output, &self.display()),
        }
    }
}

#[derive(Clone, Copy, Debug)]
struct Instruction {
    opcode: u8,
    a: usize,
    b: usize,
    c: usize,
}

#[derive(Debug)]
struct Function {
    name: String,
    registers: usize,
    code: Vec<Instruction>,
}

#[derive(Debug)]
struct State {
    name: String,
    initial: Value,
}

#[derive(Clone, Debug)]
struct Widget {
    kind: u8,
    parent: Option<usize>,
    text: String,
    style: String,
}

#[derive(Debug)]
struct Binding {
    widget: usize,
    function: usize,
}

/// A fully decoded and verified package. Fields stay private so invalid bytecode
/// cannot be constructed through the public execution API.
#[derive(Debug)]
pub struct Package {
    constants: Vec<Value>,
    states: Vec<State>,
    functions: Vec<Function>,
    widgets: Vec<Widget>,
    bindings: Vec<Binding>,
    events: Vec<Option<usize>>,
}

struct Reader<'a> {
    data: &'a [u8],
    position: usize,
}

impl<'a> Reader<'a> {
    fn bytes(&mut self, count: usize) -> Result<&'a [u8]> {
        let end = self.position.checked_add(count).ok_or("length overflow")?;
        let bytes = self
            .data
            .get(self.position..end)
            .ok_or("truncated package")?;
        self.position = end;
        Ok(bytes)
    }

    fn u8(&mut self) -> Result<u8> {
        Ok(self.bytes(1)?[0])
    }

    fn u16(&mut self) -> Result<usize> {
        let bytes = self.bytes(2)?;
        Ok(u16::from_le_bytes([bytes[0], bytes[1]]) as usize)
    }

    fn u32(&mut self) -> Result<usize> {
        let bytes = self.bytes(4)?;
        Ok(u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]) as usize)
    }

    fn count(&mut self, maximum: usize, label: &str) -> Result<usize> {
        let count = self.u16()?;
        if count > maximum {
            return Err(format!("too many {label}"));
        }
        Ok(count)
    }

    fn string(&mut self) -> Result<String> {
        let count = self.u32()?;
        if count > MAX_STRING_BYTES {
            return Err("string exceeds 65536 bytes".into());
        }
        String::from_utf8(self.bytes(count)?.to_vec()).map_err(|_| "invalid UTF-8".into())
    }
}

fn constant_string(constants: &[Value], index: usize) -> Result<String> {
    match constants.get(index) {
        Some(Value::String(value)) => Ok(value.clone()),
        _ => Err("expected a string constant reference".into()),
    }
}

fn add_string_storage(total: &mut usize, amount: usize) -> Result<()> {
    if amount > MAX_STRING_STORAGE_BYTES.saturating_sub(*total) {
        return Err("string storage exceeds 4 MiB".into());
    }
    *total += amount;
    Ok(())
}

fn crc32(bytes: &[u8]) -> u32 {
    let mut value = u32::MAX;
    for byte in bytes {
        value ^= u32::from(*byte);
        for _ in 0..8 {
            value = (value >> 1) ^ (0xedb88320 & (0u32.wrapping_sub(value & 1)));
        }
    }
    !value
}

impl Package {
    pub fn from_bytes(bytes: &[u8]) -> Result<Self> {
        if bytes.len() > MAX_PACKAGE_BYTES {
            return Err("package exceeds 1 MiB".into());
        }
        let mut header = Reader {
            data: bytes,
            position: 0,
        };
        if header.bytes(4)? != b"UVM1" {
            return Err("invalid package magic".into());
        }
        if header.u16()? != 1 || header.u16()? != 1 {
            return Err("unsupported package version or native ABI".into());
        }
        let length = header.u32()?;
        let checksum = header.u32()? as u32;
        let payload = header.bytes(length)?;
        if header.position != bytes.len() {
            return Err("trailing package bytes".into());
        }
        if crc32(payload) != checksum {
            return Err("package checksum mismatch".into());
        }
        let mut reader = Reader {
            data: payload,
            position: 0,
        };
        let constant_count = reader.u16()?;
        if constant_count == 0 {
            return Err("constant pool is empty".into());
        }
        let mut constants = Vec::new();
        let mut decoded_strings = 0;
        for _ in 0..constant_count {
            let value = match reader.u8()? {
                0 => Value::Null,
                1 => {
                    let mut encoded = [0; 8];
                    encoded.copy_from_slice(reader.bytes(8)?);
                    let value = f64::from_le_bytes(encoded);
                    if !value.is_finite() {
                        return Err("non-finite numeric constant".into());
                    }
                    Value::Number(value)
                }
                2 => match reader.u8()? {
                    0 => Value::Bool(false),
                    1 => Value::Bool(true),
                    _ => return Err("invalid boolean constant".into()),
                },
                3 => Value::String(reader.string()?),
                _ => return Err("unknown constant tag".into()),
            };
            add_string_storage(&mut decoded_strings, value.string_bytes())?;
            constants.push(value);
        }
        let state_count = reader.count(1024, "states")?;
        let mut states = Vec::new();
        for _ in 0..state_count {
            let name = constant_string(&constants, reader.u16()?)?;
            let initial = constants
                .get(reader.u16()?)
                .ok_or("invalid state constant")?
                .clone();
            add_string_storage(&mut decoded_strings, name.len() + initial.string_bytes())?;
            states.push(State { name, initial });
        }
        let function_count = reader.count(4096, "functions")?;
        let mut functions = Vec::new();
        for _ in 0..function_count {
            let name = constant_string(&constants, reader.u16()?)?;
            add_string_storage(&mut decoded_strings, name.len())?;
            let registers = reader.u16()?;
            if !(1..=256).contains(&registers) {
                return Err("function register count must be 1..256".into());
            }
            let count = reader.u32()?;
            if !(1..=65536).contains(&count) {
                return Err("function instruction count must be 1..65536".into());
            }
            // Reject impossible counts before allocating instruction storage.
            if count > (reader.data.len() - reader.position) / 8 {
                return Err("truncated function instructions".into());
            }
            let mut code = Vec::with_capacity(count);
            for _ in 0..count {
                code.push(Instruction {
                    opcode: reader.u8()?,
                    a: reader.u8()? as usize,
                    b: reader.u16()?,
                    c: reader.u32()?,
                });
            }
            let function = Function {
                name,
                registers,
                code,
            };
            verify_function(&function, constants.len(), states.len())?;
            functions.push(function);
        }
        let widget_count = reader.count(4096, "widgets")?;
        if widget_count == 0 {
            return Err("package needs a root View".into());
        }
        let mut widgets: Vec<Widget> = Vec::new();
        for id in 0..widget_count {
            let kind = reader.u8()?;
            let parent = reader.u16()?;
            let text = constant_string(&constants, reader.u16()?)?;
            let style = constant_string(&constants, reader.u16()?)?;
            add_string_storage(&mut decoded_strings, text.len() + style.len())?;
            if kind > 2 {
                return Err("invalid widget kind".into());
            }
            let parent = if id == 0 {
                if kind != 0 || parent != 65535 {
                    return Err("widget 0 must be the root View".into());
                }
                None
            } else {
                if parent >= id || widgets[parent].kind != 0 {
                    return Err("widget parent must be an earlier View".into());
                }
                Some(parent)
            };
            if !valid_style_json(&style) {
                return Err("widget style must be a JSON object (maximum nesting 32)".into());
            }
            widgets.push(Widget {
                kind,
                parent,
                text,
                style,
            });
        }
        let binding_count = reader.count(4096, "bindings")?;
        let mut bindings = Vec::new();
        let mut bound = vec![false; widget_count];
        for _ in 0..binding_count {
            let widget = reader.u16()?;
            let function = reader.u16()?;
            if widget >= widget_count || widgets[widget].kind == 0 || bound[widget] {
                return Err("invalid or duplicate text binding".into());
            }
            let code = &functions
                .get(function)
                .ok_or("invalid binding function")?
                .code;
            if code.iter().any(|instruction| instruction.opcode == 2) {
                return Err("binding functions cannot STORE_STATE".into());
            }
            bound[widget] = true;
            bindings.push(Binding { widget, function });
        }
        let event_count = reader.count(4096, "events")?;
        let mut events = vec![None; widget_count];
        for _ in 0..event_count {
            let widget = reader.u16()?;
            let function = reader.u16()?;
            if widget >= widget_count || widgets[widget].kind != 2 || events[widget].is_some() {
                return Err("invalid or duplicate click event".into());
            }
            if function >= functions.len() {
                return Err("invalid event function".into());
            }
            events[widget] = Some(function);
        }
        if reader.position != payload.len() {
            return Err("trailing payload bytes".into());
        }
        Ok(Self {
            constants,
            states,
            functions,
            widgets,
            bindings,
            events,
        })
    }
}

type Registers = [u64; 4];

fn writes(instruction: &Instruction) -> Option<usize> {
    match instruction.opcode {
        0 | 1 | 3..=13 | 17 => Some(instruction.a),
        _ => None,
    }
}

fn reads(instruction: &Instruction) -> [Option<usize>; 2] {
    match instruction.opcode {
        2 | 15 | 16 => [Some(instruction.a), None],
        3 | 12 | 13 | 17 => [Some(instruction.b), None],
        4..=11 => [Some(instruction.b), Some(instruction.c)],
        _ => [None, None],
    }
}

fn successors(instruction: &Instruction, pc: usize, count: usize) -> [Option<usize>; 2] {
    match instruction.opcode {
        14 => [Some(instruction.c), None],
        15 => [Some(instruction.c), Some(pc + 1)],
        16 => [None, None],
        _ => [Some((pc + 1).min(count)), None],
    }
}

fn verify_function(function: &Function, constants: usize, states: usize) -> Result<()> {
    let count = function.code.len();
    for (pc, instruction) in function.code.iter().enumerate() {
        let Instruction { opcode, a, b, c } = *instruction;
        let valid = match opcode {
            0 => a < function.registers && b < constants && c == 0,
            1 | 2 => a < function.registers && b < states && c == 0,
            3 | 12 | 13 | 17 => a < function.registers && b < function.registers && c == 0,
            4..=11 => a < function.registers && b < function.registers && c < function.registers,
            14 => a == 0 && b == 0 && c < count,
            15 => a < function.registers && b == 0 && c < count,
            16 => a < function.registers && b == 0 && c == 0,
            _ => false,
        };
        if !valid {
            return Err(format!("invalid instruction in {} at {pc}", function.name));
        }
    }
    // A monotone intersection analysis handles back edges and branch merges.
    // None means unreachable, rather than an initialized or uninitialized set.
    let mut inputs: Vec<Option<Registers>> = vec![None; count];
    inputs[0] = Some([0; 4]);
    let mut queue = VecDeque::from([0]);
    let mut queued = vec![false; count];
    queued[0] = true;
    while let Some(pc) = queue.pop_front() {
        queued[pc] = false;
        let mut output = inputs[pc].expect("only reachable instructions are queued");
        if let Some(register) = writes(&function.code[pc]) {
            output[register / 64] |= 1 << (register % 64);
        }
        for successor in successors(&function.code[pc], pc, count)
            .into_iter()
            .flatten()
        {
            if successor >= count {
                return Err(format!("reachable fallthrough in {}", function.name));
            }
            let merged = if let Some(previous) = inputs[successor] {
                std::array::from_fn(|i| previous[i] & output[i])
            } else {
                output
            };
            if inputs[successor] != Some(merged) {
                inputs[successor] = Some(merged);
                if !queued[successor] {
                    queued[successor] = true;
                    queue.push_back(successor);
                }
            }
        }
    }
    for (pc, input) in inputs.iter().enumerate() {
        if let Some(input) = input {
            for register in reads(&function.code[pc]).into_iter().flatten() {
                if input[register / 64] & (1 << (register % 64)) == 0 {
                    return Err(format!(
                        "uninitialized register in {} at {pc}",
                        function.name
                    ));
                }
            }
        }
    }
    Ok(())
}

fn set_bit(bits: &mut [u64], id: usize) {
    bits[id / 64] |= 1 << (id % 64);
}

fn intersects(left: &[u64], right: &[u64]) -> bool {
    left.iter().zip(right).any(|(a, b)| a & b != 0)
}

#[derive(Default)]
struct Metrics {
    instructions: u64,
    bindings_evaluated: usize,
}

fn register(registers: &[Option<Value>], id: usize) -> Result<&Value> {
    registers
        .get(id)
        .and_then(Option::as_ref)
        .ok_or_else(|| "uninitialized register".into())
}

fn execute(
    function: &Function,
    constants: &[Value],
    states: &mut [Value],
    changed: &mut [u64],
    budget: u64,
    metrics: &mut Metrics,
    live_strings: &mut usize,
) -> Result<(Value, Vec<u64>)> {
    let mut registers = vec![None; function.registers];
    let mut register_strings = 0;
    let mut dependencies = vec![0; states.len().div_ceil(64)];
    let mut pc = 0;
    loop {
        if metrics.instructions >= budget {
            return Err("instruction budget exhausted".into());
        }
        let instruction = function
            .code
            .get(pc)
            .ok_or("instruction pointer out of bounds")?;
        metrics.instructions += 1;
        let Instruction { opcode, a, b, c } = *instruction;
        pc += 1;
        let result = match opcode {
            0 => Some(constants[b].clone()),
            1 => {
                set_bit(&mut dependencies, b);
                Some(states[b].clone())
            }
            2 => {
                let value = register(&registers, a)?;
                if !states[b].same_type(value) {
                    return Err("state assignment changes its scalar type".into());
                }
                if !states[b].same_value(value) {
                    let next = *live_strings - states[b].string_bytes() + value.string_bytes();
                    if next + register_strings > MAX_STRING_STORAGE_BYTES {
                        return Err("live string storage exceeds 4 MiB".into());
                    }
                    states[b] = value.clone();
                    *live_strings = next;
                    set_bit(changed, b);
                }
                None
            }
            3 => Some(register(&registers, b)?.clone()),
            4 => {
                let left = register(&registers, b)?;
                let right = register(&registers, c)?;
                if matches!(left, Value::String(_)) || matches!(right, Value::String(_)) {
                    let mut text = left.display();
                    let suffix = right.display();
                    if text.len() + suffix.len() > MAX_STRING_BYTES {
                        return Err("produced string exceeds 65536 bytes".into());
                    }
                    text.push_str(&suffix);
                    Some(Value::String(text))
                } else {
                    Some(Value::Number(left.number()? + right.number()?))
                }
            }
            5..=8 => {
                let left = register(&registers, b)?.number()?;
                let right = register(&registers, c)?.number()?;
                Some(Value::Number(match opcode {
                    5 => left - right,
                    6 => left * right,
                    7 => left / right,
                    _ => left % right,
                }))
            }
            9 => Some(Value::Bool(
                register(&registers, b)? == register(&registers, c)?,
            )),
            10 | 11 => {
                let left = register(&registers, b)?.number()?;
                let right = register(&registers, c)?.number()?;
                Some(Value::Bool(if opcode == 10 {
                    left < right
                } else {
                    left <= right
                }))
            }
            12 => Some(Value::Bool(!register(&registers, b)?.boolean()?)),
            13 => Some(Value::Number(-register(&registers, b)?.number()?)),
            14 => {
                pc = c;
                None
            }
            15 => {
                if !register(&registers, a)?.boolean()? {
                    pc = c;
                }
                None
            }
            16 => {
                return Ok((
                    registers[a].take().ok_or("uninitialized register")?,
                    dependencies,
                ))
            }
            17 => Some(Value::String(register(&registers, b)?.display())),
            _ => return Err("invalid opcode".into()),
        };
        if let Some(value) = result {
            let previous = registers[a].as_ref().map_or(0, Value::string_bytes);
            let next = register_strings - previous + value.string_bytes();
            if *live_strings + next > MAX_STRING_STORAGE_BYTES {
                return Err("live string storage exceeds 4 MiB".into());
            }
            register_strings = next;
            registers[a] = Some(value);
        }
    }
}

/// One mounted application. Native resource ownership stays in the platform host.
pub struct Runtime {
    package: Package,
    budget: u64,
    states: Vec<Value>,
    widgets: Vec<Widget>,
    dependencies: Vec<Vec<u64>>,
    updates: Vec<(usize, String)>,
    metrics: Metrics,
    disposed: bool,
    faulted: bool,
    live_strings: usize,
}

impl Runtime {
    pub fn new(package: Package, budget: u64) -> Result<Self> {
        if budget == 0 {
            return Err("instruction budget must be positive".into());
        }
        let mut runtime = Self {
            package,
            budget,
            states: Vec::new(),
            widgets: Vec::new(),
            dependencies: Vec::new(),
            updates: Vec::new(),
            metrics: Metrics::default(),
            disposed: true,
            faulted: false,
            live_strings: 0,
        };
        runtime.reset()?;
        Ok(runtime)
    }

    fn clear_command(&mut self) {
        self.metrics = Metrics::default();
        self.live_strings -= self
            .updates
            .iter()
            .map(|(_, text)| text.len())
            .sum::<usize>();
        self.updates.clear();
    }

    fn release(&mut self) {
        self.states.clear();
        self.widgets.clear();
        self.dependencies.clear();
        self.updates.clear();
        self.disposed = true;
        self.live_strings = 0;
    }

    fn fail(&mut self, error: String) -> String {
        self.release();
        self.faulted = true;
        format!("{error}; application faulted, reset required")
    }

    fn reset(&mut self) -> Result<()> {
        self.release();
        self.clear_command();
        self.faulted = false;
        self.states = self
            .package
            .states
            .iter()
            .map(|state| state.initial.clone())
            .collect();
        self.widgets = self.package.widgets.clone();
        self.live_strings = self.states.iter().map(Value::string_bytes).sum::<usize>()
            + self
                .widgets
                .iter()
                .map(|widget| widget.text.len() + widget.style.len())
                .sum::<usize>();
        if self.live_strings > MAX_STRING_STORAGE_BYTES {
            return Err(self.fail("live string storage exceeds 4 MiB".into()));
        }
        self.dependencies =
            vec![vec![0; self.states.len().div_ceil(64)]; self.package.bindings.len()];
        self.disposed = false;
        if let Err(error) = self.flush(None) {
            return Err(self.fail(error));
        }
        Ok(())
    }

    fn flush(&mut self, changed: Option<&[u64]>) -> Result<()> {
        for (id, binding) in self.package.bindings.iter().enumerate() {
            if changed.is_some_and(|changed| !intersects(&self.dependencies[id], changed)) {
                continue;
            }
            self.metrics.bindings_evaluated += 1;
            let mut unused_changes = vec![0; self.states.len().div_ceil(64)];
            let (value, dependencies) = execute(
                &self.package.functions[binding.function],
                &self.package.constants,
                &mut self.states,
                &mut unused_changes,
                self.budget,
                &mut self.metrics,
                &mut self.live_strings,
            )?;
            self.dependencies[id] = dependencies;
            let text = value.display();
            if changed.is_none() || self.widgets[binding.widget].text != text {
                let next =
                    self.live_strings - self.widgets[binding.widget].text.len() + text.len() * 2;
                if next > MAX_STRING_STORAGE_BYTES {
                    return Err("live string storage exceeds 4 MiB".into());
                }
                self.widgets[binding.widget].text = text.clone();
                self.updates.push((binding.widget, text));
                self.live_strings = next;
            }
        }
        Ok(())
    }

    fn click(&mut self, widget: usize) -> Result<()> {
        if self.faulted {
            return Err("application faulted; reset required".into());
        }
        if self.disposed {
            return Err("application is disposed; reset required".into());
        }
        let function = self
            .package
            .events
            .get(widget)
            .copied()
            .flatten()
            .ok_or("widget has no click handler")?;
        let mut changed = vec![0; self.states.len().div_ceil(64)];
        let result = execute(
            &self.package.functions[function],
            &self.package.constants,
            &mut self.states,
            &mut changed,
            self.budget,
            &mut self.metrics,
            &mut self.live_strings,
        )
        .and_then(|_| self.flush(Some(&changed)));
        if let Err(error) = result {
            return Err(self.fail(error));
        }
        Ok(())
    }

    /// Initial snapshot includes mount updates; the `snapshot` command clears
    /// command metrics and updates before producing its reply.
    pub fn snapshot_json(&self) -> Result<String> {
        if self.faulted {
            return Err("application faulted; reset required".into());
        }
        let mut output = String::from("{\"type\":\"snapshot\",\"states\":[");
        for (id, value) in self.states.iter().enumerate() {
            if id != 0 {
                output.push(',');
            }
            let _ = write!(output, "{{\"id\":{id},\"name\":");
            json_string(&mut output, &self.package.states[id].name);
            output.push_str(",\"value\":");
            value.json(&mut output);
            output.push('}');
        }
        output.push_str("],\"widgets\":[");
        for (id, widget) in self.widgets.iter().enumerate() {
            if id != 0 {
                output.push(',');
            }
            let _ = write!(
                output,
                "{{\"id\":{id},\"kind\":\"{}\",\"parent\":",
                ["View", "Text", "Button"][widget.kind as usize]
            );
            if let Some(parent) = widget.parent {
                let _ = write!(output, "{parent}");
            } else {
                output.push_str("null");
            }
            output.push_str(",\"text\":");
            json_string(&mut output, &widget.text);
            output.push_str(",\"style\":");
            json_string(&mut output, &widget.style);
            output.push('}');
        }
        output.push_str("],\"updates\":[");
        for (index, (id, text)) in self.updates.iter().enumerate() {
            if index != 0 {
                output.push(',');
            }
            let _ = write!(output, "{{\"id\":{id},\"property\":\"text\",\"value\":");
            json_string(&mut output, text);
            output.push('}');
        }
        let subscriptions: u32 = self
            .dependencies
            .iter()
            .flatten()
            .map(|word| word.count_ones())
            .sum();
        let _ = write!(output, "],\"metrics\":{{\"instructions\":{},\"bindingsEvaluated\":{},\"subscriptions\":{},\"widgetCount\":{}}},\"disposed\":{}}}",
            self.metrics.instructions, self.metrics.bindings_evaluated, subscriptions, self.widgets.len(), self.disposed);
        Ok(output)
    }

    /// None means quit. All other inputs produce exactly one JSON reply.
    pub fn command(&mut self, command: &str) -> Option<String> {
        self.clear_command();
        let mut parts = command.split_whitespace();
        let verb = parts.next().unwrap_or("");
        let first = parts.next();
        let extra = parts.next();
        let result = match (verb, first, extra) {
            ("quit", None, None) => return None,
            ("snapshot", None, None) => Ok(()),
            ("reset", None, None) => self.reset(),
            ("dispose", None, None) => {
                self.release();
                self.faulted = false;
                Ok(())
            }
            ("click", Some(id), None)
                if !id.is_empty() && id.bytes().all(|byte| byte.is_ascii_digit()) =>
            {
                match id.parse::<usize>() {
                    Ok(id) => self.click(id),
                    Err(_) => Err("invalid widget ID".into()),
                }
            }
            _ => Err("invalid command".into()),
        };
        Some(match result.and_then(|_| self.snapshot_json()) {
            Ok(snapshot) => snapshot,
            Err(error) => error_json(&error),
        })
    }
}

fn json_string(output: &mut String, value: &str) {
    output.push('"');
    for character in value.chars() {
        match character {
            '"' => output.push_str("\\\""),
            '\\' => output.push_str("\\\\"),
            '\n' => output.push_str("\\n"),
            '\r' => output.push_str("\\r"),
            '\t' => output.push_str("\\t"),
            '\u{08}' => output.push_str("\\b"),
            '\u{0c}' => output.push_str("\\f"),
            value if value < '\u{20}' => {
                let _ = write!(output, "\\u{:04x}", value as u32);
            }
            value => output.push(value),
        }
    }
    output.push('"');
}

pub fn error_json(message: &str) -> String {
    let mut output = String::from("{\"type\":\"error\",\"message\":");
    json_string(&mut output, message);
    output.push('}');
    output
}

// Styles are opaque to the VM, but the package promises syntactically valid JSON
// objects. This bounded recognizer does not evaluate or interpret their values.
fn valid_style_json(text: &str) -> bool {
    struct Json<'a> {
        bytes: &'a [u8],
        pos: usize,
    }
    impl Json<'_> {
        fn whitespace(&mut self) {
            while self
                .bytes
                .get(self.pos)
                .is_some_and(|byte| matches!(byte, b' ' | b'\t' | b'\r' | b'\n'))
            {
                self.pos += 1;
            }
        }
        fn take(&mut self, byte: u8) -> bool {
            self.whitespace();
            if self.bytes.get(self.pos) == Some(&byte) {
                self.pos += 1;
                true
            } else {
                false
            }
        }
        fn string(&mut self) -> bool {
            if !self.take(b'"') {
                return false;
            }
            while let Some(&byte) = self.bytes.get(self.pos) {
                self.pos += 1;
                match byte {
                    b'"' => return true,
                    0..=31 => return false,
                    b'\\' => {
                        let Some(&escaped) = self.bytes.get(self.pos) else {
                            return false;
                        };
                        self.pos += 1;
                        if escaped == b'u' {
                            for _ in 0..4 {
                                if !self.bytes.get(self.pos).is_some_and(u8::is_ascii_hexdigit) {
                                    return false;
                                }
                                self.pos += 1;
                            }
                        } else if !matches!(
                            escaped,
                            b'"' | b'\\' | b'/' | b'b' | b'f' | b'n' | b'r' | b't'
                        ) {
                            return false;
                        }
                    }
                    _ => {}
                }
            }
            false
        }
        fn number(&mut self) -> bool {
            if self.bytes.get(self.pos) == Some(&b'-') {
                self.pos += 1;
            }
            match self.bytes.get(self.pos) {
                Some(b'0') => self.pos += 1,
                Some(b'1'..=b'9') => {
                    self.pos += 1;
                    while self.bytes.get(self.pos).is_some_and(u8::is_ascii_digit) {
                        self.pos += 1;
                    }
                }
                _ => return false,
            }
            if self.bytes.get(self.pos) == Some(&b'.') {
                self.pos += 1;
                let start = self.pos;
                while self.bytes.get(self.pos).is_some_and(u8::is_ascii_digit) {
                    self.pos += 1;
                }
                if self.pos == start {
                    return false;
                }
            }
            if self
                .bytes
                .get(self.pos)
                .is_some_and(|byte| matches!(byte, b'e' | b'E'))
            {
                self.pos += 1;
                if self
                    .bytes
                    .get(self.pos)
                    .is_some_and(|byte| matches!(byte, b'+' | b'-'))
                {
                    self.pos += 1;
                }
                let start = self.pos;
                while self.bytes.get(self.pos).is_some_and(u8::is_ascii_digit) {
                    self.pos += 1;
                }
                if self.pos == start {
                    return false;
                }
            }
            true
        }
        fn value(&mut self, depth: usize) -> bool {
            if depth > 32 {
                return false;
            }
            self.whitespace();
            match self.bytes.get(self.pos).copied() {
                Some(b'"') => self.string(),
                Some(b'{') => self.object(depth + 1),
                Some(b'[') => {
                    self.pos += 1;
                    if self.take(b']') {
                        return true;
                    }
                    loop {
                        if !self.value(depth + 1) {
                            return false;
                        }
                        if self.take(b']') {
                            return true;
                        }
                        if !self.take(b',') {
                            return false;
                        }
                    }
                }
                Some(b't' | b'f' | b'n') => {
                    let literal: &[u8] = match self.bytes[self.pos] {
                        b't' => b"true",
                        b'f' => b"false",
                        _ => b"null",
                    };
                    if self.bytes[self.pos..].starts_with(literal) {
                        self.pos += literal.len();
                        true
                    } else {
                        false
                    }
                }
                Some(b'-' | b'0'..=b'9') => self.number(),
                _ => false,
            }
        }
        fn object(&mut self, depth: usize) -> bool {
            if depth > 32 || !self.take(b'{') {
                return false;
            }
            if self.take(b'}') {
                return true;
            }
            loop {
                if !self.string() || !self.take(b':') || !self.value(depth) {
                    return false;
                }
                if self.take(b'}') {
                    return true;
                }
                if !self.take(b',') {
                    return false;
                }
            }
        }
    }
    let mut parser = Json {
        bytes: text.as_bytes(),
        pos: 0,
    };
    let valid = parser.object(1);
    parser.whitespace();
    valid && parser.pos == parser.bytes.len()
}

#[cfg(test)]
mod tests;
