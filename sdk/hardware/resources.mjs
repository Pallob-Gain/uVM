// uVM SDK-owned static GPIO configuration. Project license not yet selected.
// These trusted build helpers consume compiler-checked literal values. They
// never import, evaluate or execute application TypeScript.

const schemas = Object.freeze({
	input: { required: ['pin'], fields: ['pin', 'pull'] },
	output: { required: ['pin'], fields: ['pin', 'initial'] },
});

function options(value, direction) {
	const schema = schemas[direction];
	if (!value || typeof value !== 'object' || Array.isArray(value))
		throw new Error('Expected a static GPIO configuration object');
	for (const field of schema.required)
		if (!Object.hasOwn(value, field)) throw new Error(`Missing GPIO option ${field}`);
	for (const field of Object.keys(value))
		if (!schema.fields.includes(field)) throw new Error(`Unsupported GPIO option ${field}`);
	if (!Number.isInteger(value.pin)) throw new Error('GPIO pin must be an integer');
	return value;
}

export function configureInput(value) {
	const { pin, pull = 'none' } = options(value, 'input');
	if (!['none', 'up', 'down'].includes(pull)) throw new Error('Invalid GPIO pull configuration');
	return { pin, direction: 'input', initial: pull === 'up', pull };
}

export function configureOutput(value) {
	const { pin, initial = false } = options(value, 'output');
	if (typeof initial !== 'boolean') throw new Error('GPIO initial level must be a boolean');
	return { pin, direction: 'output', initial, pull: 'none' };
}
