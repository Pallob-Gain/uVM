// uVM prototype compiler tests. A project license has not yet been selected.

import assert from 'node:assert/strict';
import test from 'node:test';
import { compileSource } from '../compiler/index.mjs';
import { crc32 } from '../compiler/bytecode.mjs';

const imports = 'import { View, Text, Button, state } from "@uvm/ui";';
const app = body => `${imports}\nexport function App() { ${body} }`;

function decode(buffer) {
	let offset = 16;
	const u8 = () => buffer.readUInt8(offset++);
	const u16 = () => { const value = buffer.readUInt16LE(offset); offset += 2; return value; };
	const u32 = () => { const value = buffer.readUInt32LE(offset); offset += 4; return value; };
	const string = () => { const length = u32(), value = buffer.toString('utf8', offset, offset + length); offset += length; return value; };
	const count = u16();
	const constants = [];
	for (let index = 0; index < count; index++) {
		const kind = u8();
		if (kind === 0) constants.push(null);
		else if (kind === 1) { constants.push(buffer.readDoubleLE(offset)); offset += 8; }
		else if (kind === 2) constants.push(Boolean(u8()));
		else constants.push(string());
	}
	const states = Array.from({ length: u16() }, () => ({ name: constants[u16()], initial: constants[u16()] }));
	const functions = Array.from({ length: u16() }, () => {
		const name = constants[u16()], registers = u16(), count = u32();
		const instructions = Array.from({ length: count }, () => [u8(), u8(), u16(), u32()]);
		return { name, registers, instructions };
	});
	const widgets = Array.from({ length: u16() }, () => ({ kind: u8(), parent: u16(), text: constants[u16()], style: JSON.parse(constants[u16()]) }));
	const bindings = Array.from({ length: u16() }, () => ({ widget: u16(), fn: u16() }));
	const events = Array.from({ length: u16() }, () => ({ widget: u16(), fn: u16() }));
	assert.equal(offset, buffer.length, 'All bytes belong to the documented package sections');
	return { constants, states, functions, widgets, bindings, events };
}

test('counter compiles into a checksummed binary with stable widget and state references', () => {
	const binary = compileSource(app(`
		const count = state(0);
		return <View style={{flex: 1, backgroundColor: '#101010'}}>
			<Text>Counter: {count.value}</Text>
			<Text>Double: {count.value * 2}</Text>
			<Button onClick={() => count.value++}>Increase</Button>
			<Button onClick={() => count.value--}>Decrease</Button>
			<Button onClick={() => count.value = 0}>Reset</Button>
		</View>;
	`));
	assert.equal(binary.toString('ascii', 0, 4), 'UVM1');
	assert.equal(binary.readUInt16LE(4), 1);
	assert.equal(binary.readUInt16LE(6), 1);
	assert.equal(binary.readUInt32LE(8), binary.length - 16);
	assert.equal(binary.readUInt32LE(12), crc32(binary.subarray(16)));
	const output = decode(binary);
	assert.deepEqual(output.states, [{ name: 'count', initial: 0 }]);
	assert.equal(output.widgets.length, 6);
	assert.deepEqual(output.widgets.map(widget => widget.parent), [65535, 0, 0, 0, 0, 0]);
	assert.deepEqual(output.bindings.map(binding => binding.widget), [1, 2]);
	assert.deepEqual(output.events.map(event => event.widget), [3, 4, 5]);
	assert.deepEqual(output.widgets.slice(3).map(widget => widget.text), ['Increase', 'Decrease', 'Reset']);
	assert.ok(!binary.includes(Buffer.from('export function App')), 'Source is not embedded or executed');
});

test('CRC implementation matches the standard check vector', () => {
	assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
});

test('static JSX supports nested Views, literal text entities and normalized whitespace', () => {
	const output = decode(compileSource(app(`return <View><View><Text>
		Hello &amp; world &#x1F680;
		second line
	</Text></View></View>;`)));
	assert.deepEqual(output.widgets.map(widget => widget.parent), [65535, 0, 1]);
	assert.equal(output.widgets[2].text, 'Hello & world 🚀 second line');
	assert.equal(output.functions.length, 0);
});

test('conditional bindings and bounded-loop handlers compile through the same language pipeline', () => {
	const output = decode(compileSource(app(`
		const enabled = state(true); const count = state(0);
		return <View><Text>{enabled.value ? count.value : 0}</Text>
		<Button onClick={() => { let n = 0; while (n < 2) { count.value += 1; n++; }
			if (count.value > 2) { enabled.value = false; } else { enabled.value = true; }
		}}>Run</Button></View>;
	`)));
	assert.equal(output.states.length, 2);
	assert.equal(output.bindings.length, 1);
	assert.equal(output.events.length, 1);
	const binding = output.functions[output.bindings[0].fn];
	assert.ok(binding.instructions.some(instruction => instruction[0] === 15));
	assert.ok(!binding.instructions.some(instruction => instruction[0] === 2));
});

test('real TypeScript checking rejects state assignments of incompatible types', () => {
	assert.throws(() => compileSource(app(`const count = state(0); return <View>
		<Button onClick={() => count.value = 'bad'}>Bad</Button></View>;`)), /app\.tsx:\d+:\d+:.*not assignable/);
});

test('unsupported language features report a source location instead of being ignored', () => {
	const sources = [
		app('const values = [1, 2]; return <View/>;'),
		app('return <View><Text>{Math.random()}</Text></View>;'),
		app('return <View>{true ? <Text>A</Text> : <Text>B</Text>}</View>;'),
		app('const count = state(0); return <View><Text>{count.value++}</Text></View>;'),
		app('return <View><Button onClick={() => { for (let n = 0; n < 2; n++) {} }}>Go</Button></View>;'),
		app('const count = state(0); return <View><Button onClick={() => { if (count.value) count.value++; }}>Go</Button></View>;'),
	];
	for (const source of sources) assert.throws(() => compileSource(source), /app\.tsx:\d+:\d+:/);
});

test('unknown JSX properties and dynamic styles are rejected', () => {
	assert.throws(() => compileSource(app('return <View mystery={1}/>;')), /mystery/);
	assert.throws(() => compileSource(app('const count = state(0); return <View style={{width: count.value}}/>;')), /static scalar literal/);
	assert.throws(() => compileSource(app('return <View style={{width: -1}}/>;')), /nonnegative/);
});

test('state initializers cannot execute source and non-finite literals are rejected', () => {
	assert.throws(() => compileSource(app('const count = state(1 + 2); return <View/>;')), /static scalar literal/);
	assert.throws(() => compileSource(app('const count = state(1e999); return <View/>;')), /finite/);
});
