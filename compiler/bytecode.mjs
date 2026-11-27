// uVM prototype code. A project license has not yet been selected.

export const OP = Object.freeze({ CONST: 0, LOAD_STATE: 1, STORE_STATE: 2, MOVE: 3,
	ADD: 4, SUB: 5, MUL: 6, DIV: 7, MOD: 8, EQ: 9, LT: 10, LE: 11,
	NOT: 12, NEG: 13, JUMP: 14, JUMP_FALSE: 15, RETURN: 16, TEXT: 17 });

export function crc32(bytes) {
	let crc = 0xffffffff;
	for (const byte of bytes) {
		crc ^= byte;
		for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
	}
	return (crc ^ 0xffffffff) >>> 0;
}

class Writer {
	parts = [];
	u8(value) { const bytes = Buffer.alloc(1); bytes.writeUInt8(value); this.parts.push(bytes); }
	u16(value) { const bytes = Buffer.alloc(2); bytes.writeUInt16LE(value); this.parts.push(bytes); }
	u32(value) { const bytes = Buffer.alloc(4); bytes.writeUInt32LE(value); this.parts.push(bytes); }
	f64(value) { const bytes = Buffer.alloc(8); bytes.writeDoubleLE(value); this.parts.push(bytes); }
	string(value) {
		const bytes = Buffer.from(value, 'utf8');
		if (bytes.length > 65536) throw new Error('A UTF-8 constant exceeds 65536 bytes');
		this.u32(bytes.length); this.parts.push(bytes);
	}
	finish() { return Buffer.concat(this.parts); }
}

export function encodePackage(program) {
	const writer = new Writer();
	writer.u16(program.constants.length);
	for (const constant of program.constants) {
		if (constant === null) writer.u8(0);
		else if (typeof constant === 'number') { writer.u8(1); writer.f64(constant); }
		else if (typeof constant === 'boolean') { writer.u8(2); writer.u8(Number(constant)); }
		else { writer.u8(3); writer.string(constant); }
	}
	writer.u16(program.states.length);
	for (const state of program.states) { writer.u16(state.name); writer.u16(state.initial); }
	writer.u16(program.functions.length);
	for (const fn of program.functions) {
		writer.u16(fn.name); writer.u16(Math.max(1, fn.registers)); writer.u32(fn.instructions.length);
		for (const [opcode, a, b, c] of fn.instructions) {
			writer.u8(opcode); writer.u8(a); writer.u16(b); writer.u32(c);
		}
	}
	writer.u16(program.widgets.length);
	for (const widget of program.widgets) {
		writer.u8(widget.kind); writer.u16(widget.parent); writer.u16(widget.text); writer.u16(widget.style);
	}
	for (const list of [program.bindings, program.events]) {
		writer.u16(list.length);
		for (const entry of list) { writer.u16(entry.widget); writer.u16(entry.fn); }
	}
	const payload = writer.finish();
	if (payload.length + 16 > 1048576) throw new Error('Application package exceeds 1 MiB');
	const header = Buffer.alloc(16);
	header.write('UVM1'); header.writeUInt16LE(1, 4); header.writeUInt16LE(1, 6);
	header.writeUInt32LE(payload.length, 8); header.writeUInt32LE(crc32(payload), 12);
	return Buffer.concat([header, payload]);
}
