// uVM GPIO SDK binding contribution. Project license not yet selected.
import { fileURLToPath } from 'node:url';
import { configureInput, configureOutput } from './resources.mjs';

const source = relative => fileURLToPath(new URL(relative, import.meta.url));
const native = source('./native.d.ts');
const types = source('./types.ts');

export const NATIVE_BINDINGS = Object.freeze([
	{
		source: native, export: 'gpioRead', id: 'uvm.gpio.read', version: 1,
		parameters: ['gpio'], result: 'boolean', effect: 'hardware-read',
		legacyOpcode: 'GPIO_READ',
		methods: [{ source: types, type: 'GpioInput', member: 'read' }],
	},
	{
		source: native, export: 'gpioWrite', id: 'uvm.gpio.write', version: 1,
		parameters: ['gpio', 'boolean'], result: 'void', effect: 'hardware-write',
		legacyOpcode: 'GPIO_WRITE',
		methods: [{ source: types, type: 'GpioOutput', member: 'write' }],
	},
]);

export const RESOURCE_BINDINGS = Object.freeze([
	{ source: native, export: 'input', collection: 'gpios', handleKind: 'gpio', direction: 'input', handle: {}, configure: configureInput },
	{ source: native, export: 'output', collection: 'gpios', handleKind: 'gpio', direction: 'output', handle: {}, configure: configureOutput },
]);
