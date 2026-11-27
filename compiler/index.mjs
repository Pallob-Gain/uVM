// uVM prototype compiler. A project license has not yet been selected.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { OP, encodePackage } from './bytecode.mjs';

const sdkPath = fileURLToPath(new URL('../sdk/ui.d.ts', import.meta.url));
const widgetKinds = { View: 0, Text: 1, Button: 2 };
const styleKeys = new Set(['flex', 'flexDirection', 'alignItems', 'justifyContent',
	'backgroundColor', 'color', 'fontSize', 'padding', 'gap', 'width', 'height']);

export function compileFile(fileName) {
	return compileSource(fs.readFileSync(fileName, 'utf8'), { fileName });
}

export function compileSource(source, { fileName = 'app.tsx' } = {}) {
	fileName = path.resolve(fileName);
	const options = { strict: true, noEmit: true, target: ts.ScriptTarget.ES2022,
		module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
		jsx: ts.JsxEmit.Preserve, types: [], lib: ['lib.es2022.d.ts'], skipLibCheck: false };
	const host = ts.createCompilerHost(options);
	const originalGetSourceFile = host.getSourceFile.bind(host);
	host.getSourceFile = (name, languageVersion, onError, shouldCreateNewSourceFile) =>
		path.resolve(name) === fileName
			? ts.createSourceFile(name, source, languageVersion, true, ts.ScriptKind.TSX)
			: originalGetSourceFile(name, languageVersion, onError, shouldCreateNewSourceFile);
	const program = ts.createProgram([fileName, sdkPath], options, host);
	const diagnostics = ts.getPreEmitDiagnostics(program);
	if (diagnostics.length) {
		throw new Error(diagnostics.map(diagnostic => {
			const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n');
			if (!diagnostic.file || diagnostic.start === undefined) return message;
			const { line, character } = diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start);
			return `${diagnostic.file.fileName}:${line + 1}:${character + 1}: ${message}`;
		}).join('\n'));
	}
	return new Compiler(program.getSourceFile(fileName), program.getTypeChecker()).compile();
}

class Compiler {
	constants = [];
	constantIds = new Map();
	states = [];
	stateIds = new Map();
	functions = [];
	widgets = [];
	bindings = [];
	events = [];
	imports = new Set();
	constructor(sourceFile, checker) { this.sourceFile = sourceFile; this.checker = checker; }
	fail(node, message) {
		const { line, character } = this.sourceFile.getLineAndCharacterOfPosition(node.getStart(this.sourceFile));
		throw new Error(`${this.sourceFile.fileName}:${line + 1}:${character + 1}: ${message}`);
	}
	constant(value, node = this.sourceFile) {
		if (typeof value === 'number' && !Number.isFinite(value)) this.fail(node, 'Numeric literals must be finite');
		if (typeof value === 'string' && !value.isWellFormed()) this.fail(node, 'Strings cannot contain unpaired UTF-16 surrogates');
		if (typeof value === 'string' && Buffer.byteLength(value, 'utf8') > 65536) this.fail(node, 'String exceeds 65536 UTF-8 bytes');
		const key = `${typeof value}:${Object.is(value, -0) ? '-0' : JSON.stringify(value)}`;
		if (this.constantIds.has(key)) return this.constantIds.get(key);
		if (this.constants.length >= 65535) this.fail(node, 'Too many constants');
		const id = this.constants.length;
		this.constants.push(value); this.constantIds.set(key, id); return id;
	}
	compile() {
		let app;
		for (const statement of this.sourceFile.statements) {
			if (ts.isImportDeclaration(statement)) {
				const clause = statement.importClause;
				if (!ts.isStringLiteral(statement.moduleSpecifier) || statement.moduleSpecifier.text !== '@uvm/ui' ||
					!clause || clause.isTypeOnly || clause.name || !clause.namedBindings || !ts.isNamedImports(clause.namedBindings) || statement.attributes)
					this.fail(statement, 'Only named runtime imports from @uvm/ui are supported');
				for (const item of clause.namedBindings.elements) {
					if (item.propertyName || item.isTypeOnly || !['View', 'Text', 'Button', 'state'].includes(item.name.text))
						this.fail(item, 'Only unaliased View, Text, Button and state imports are supported');
					this.imports.add(item.name.text);
				}
			} else if (ts.isFunctionDeclaration(statement) && statement.name?.text === 'App' && !app) {
				if (statement.parameters.length || statement.typeParameters?.length || statement.asteriskToken ||
					!statement.body || !statement.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword) ||
					statement.modifiers.some(modifier => modifier.kind !== ts.SyntaxKind.ExportKeyword))
					this.fail(statement, 'App must be a synchronous exported function without parameters');
				app = statement;
			} else this.fail(statement, 'Only imports and a single exported App function are supported');
		}
		if (!app) this.fail(this.sourceFile, 'Expected export function App()');
		let returnExpression;
		for (const statement of app.body.statements) {
			if (returnExpression) this.fail(statement, 'Statements after the App return are unsupported');
			if (ts.isVariableStatement(statement)) this.stateDeclaration(statement);
			else if (ts.isReturnStatement(statement) && statement.expression) returnExpression = unwrap(statement.expression);
			else this.fail(statement, 'App supports const state declarations followed by one JSX return');
		}
		if (!returnExpression) this.fail(app, 'App must return a root View');
		this.widget(returnExpression, 65535);
		if (this.widgets[0].kind !== 0) this.fail(returnExpression, 'The root widget must be a View');
		return encodePackage(this);
	}
	literal(node) {
		node = unwrap(node);
		if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
		if (ts.isNumericLiteral(node)) return Number(node.text);
		if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
		if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
		if (node.kind === ts.SyntaxKind.NullKeyword) return null;
		if (ts.isPrefixUnaryExpression(node) && [ts.SyntaxKind.MinusToken, ts.SyntaxKind.PlusToken].includes(node.operator) && ts.isNumericLiteral(node.operand))
			return Number(node.operand.text) * (node.operator === ts.SyntaxKind.MinusToken ? -1 : 1);
		this.fail(node, 'Expected a static scalar literal');
	}
	stateDeclaration(statement) {
		if (statement.declarationList.flags !== ts.NodeFlags.Const) this.fail(statement, 'Component state must use const');
		for (const declaration of statement.declarationList.declarations) {
			const init = declaration.initializer && unwrap(declaration.initializer);
			if (!ts.isIdentifier(declaration.name) || !init || !ts.isCallExpression(init) ||
				!ts.isIdentifier(init.expression) || init.expression.text !== 'state' || !this.imports.has('state') ||
				init.arguments.length !== 1 || init.typeArguments?.length)
				this.fail(declaration, 'Component declarations must be const name = state(scalarLiteral)');
			const name = declaration.name.text;
			if (this.imports.has(name) || this.stateIds.has(name)) this.fail(declaration, `Conflicting state name ${name}`);
			if (this.states.length >= 1024) this.fail(declaration, 'At most 1024 states are supported');
			this.stateIds.set(name, this.states.length);
			this.states.push({ name: this.constant(name), initial: this.constant(this.literal(init.arguments[0]), init) });
		}
	}
	widget(node, parent) {
		node = unwrap(node);
		if (!ts.isJsxElement(node) && !ts.isJsxSelfClosingElement(node)) this.fail(node, 'Expected a static View, Text or Button element');
		const opening = ts.isJsxElement(node) ? node.openingElement : node;
		if (!ts.isIdentifier(opening.tagName) || !Object.hasOwn(widgetKinds, opening.tagName.text) || !this.imports.has(opening.tagName.text) || opening.typeArguments?.length)
			this.fail(opening, 'Only imported View, Text and Button widgets are supported');
		const kind = widgetKinds[opening.tagName.text];
		if (this.widgets.length >= 4096) this.fail(node, 'At most 4096 widgets are supported');
		const id = this.widgets.length;
		const widget = { kind, parent, text: this.constant(''), style: this.constant('{}') };
		this.widgets.push(widget);
		const seen = new Set();
		for (const attribute of opening.attributes.properties) {
			if (!ts.isJsxAttribute(attribute) || !ts.isIdentifier(attribute.name)) this.fail(attribute, 'Spread and namespaced JSX attributes are unsupported');
			const name = attribute.name.text;
			if (seen.has(name)) this.fail(attribute, `Duplicate ${name} attribute`);
			seen.add(name);
			if (!attribute.initializer || !ts.isJsxExpression(attribute.initializer) || !attribute.initializer.expression)
				this.fail(attribute, 'Widget attributes require an expression in braces');
			const value = unwrap(attribute.initializer.expression);
			if (name === 'style') widget.style = this.constant(this.style(value, kind), value);
			else if (name === 'onClick' && kind === 2) {
				if (!ts.isArrowFunction(value) || value.parameters.length || value.typeParameters?.length || value.modifiers?.length)
					this.fail(value, 'onClick requires a synchronous arrow function without parameters');
				const fn = new FunctionCompiler(this, `click_${id}`, false);
				if (ts.isBlock(value.body)) fn.block(value.body);
				else fn.expression(value.body);
				fn.finish(); this.events.push({ widget: id, fn: fn.id });
			} else this.fail(attribute, `Unsupported ${opening.tagName.text} property ${name}`);
		}
		const children = ts.isJsxElement(node) ? node.children : [];
		if (kind === 0) {
			for (const child of children) {
				if (ts.isJsxText(child) && !jsxText(child.text)) continue;
				if (ts.isJsxExpression(child) && !child.expression) continue;
				this.widget(child, id);
			}
		} else {
			const parts = [];
			for (const child of children) {
				if (ts.isJsxText(child)) { const text = decodeEntities(jsxText(child.text), child, this); if (text) parts.push(text); }
				else if (ts.isJsxExpression(child) && !child.dotDotDotToken) { if (child.expression) parts.push(child.expression); }
				else this.fail(child, 'Text and Button children must be scalar expressions or text');
			}
			if (parts.every(part => typeof part === 'string')) widget.text = this.constant(parts.join(''), node);
			else {
				const fn = new FunctionCompiler(this, `text_${id}`, true);
				let text = fn.loadConstant('', node);
				for (const part of parts) {
					const value = typeof part === 'string' ? fn.loadConstant(part, node) : fn.expression(part);
					const rendered = fn.register(node); fn.emit(OP.TEXT, rendered, value);
					const combined = fn.register(node); fn.emit(OP.ADD, combined, text, rendered); text = combined;
				}
				fn.emit(OP.RETURN, text); fn.finish(false); this.bindings.push({ widget: id, fn: fn.id });
			}
		}
	}
	style(node, kind) {
		if (!ts.isObjectLiteralExpression(node)) this.fail(node, 'Style must be a static object literal');
		const style = Object.create(null);
		for (const property of node.properties) {
			if (!ts.isPropertyAssignment(property) || (!ts.isIdentifier(property.name) && !ts.isStringLiteral(property.name)))
				this.fail(property, 'Style supports literal properties only');
			const key = property.name.text;
			if (!styleKeys.has(key)) this.fail(property, `Unsupported style property ${key}`);
			if (kind !== 0 && ['gap', 'flexDirection', 'alignItems', 'justifyContent'].includes(key))
				this.fail(property, `${key} is only supported on View containers`);
			if (Object.hasOwn(style, key)) this.fail(property, `Duplicate style property ${key}`);
			const value = this.literal(property.initializer);
			if (typeof value === 'number' && (!Number.isFinite(value) || value < 0 || value > 4096))
				this.fail(property, 'Style dimensions must be finite and nonnegative, up to 4096');
			if (['color', 'backgroundColor'].includes(key) && [...value].length > 64)
				this.fail(property, 'Color strings must be at most 64 characters');
			style[key] = value;
		}
		return JSON.stringify(style);
	}
}

class FunctionCompiler {
	instructions = [];
	registers = 0;
	scopes = [new Map()];
	constructor(compiler, name, pure) {
		this.compiler = compiler; this.pure = pure;
		if (compiler.functions.length >= 4096) compiler.fail(compiler.sourceFile, 'At most 4096 functions are supported');
		this.id = compiler.functions.length; this.name = compiler.constant(name); compiler.functions.push(this);
	}
	fail(node, message) { this.compiler.fail(node, message); }
	register(node) {
		if (this.registers >= 256) this.fail(node, 'Function exceeds the prototype limit of 256 registers');
		return this.registers++;
	}
	emit(opcode, a = 0, b = 0, c = 0) {
		if (this.instructions.length >= 65536) this.fail(this.compiler.sourceFile, 'Function exceeds 65536 instructions');
		this.instructions.push([opcode, a, b, c]); return this.instructions.length - 1;
	}
	patch(index) { this.instructions[index][3] = this.instructions.length; }
	loadConstant(value, node) { const result = this.register(node); this.emit(OP.CONST, result, this.compiler.constant(value, node)); return result; }
	finish(addReturn = true) { if (addReturn) this.emit(OP.RETURN, this.loadConstant(null, this.compiler.sourceFile)); }
	local(name) { for (let i = this.scopes.length - 1; i >= 0; i--) if (this.scopes[i].has(name)) return this.scopes[i].get(name); }
	assertType(node, kind) {
		const type = this.compiler.checker.getTypeAtLocation(node);
		const flag = kind === 'boolean' ? ts.TypeFlags.BooleanLike : ts.TypeFlags.NumberLike;
		const types = type.isUnion() ? type.types : [type];
		if (!types.every(item => item.flags & flag)) this.fail(node, `This operation requires a ${kind}; implicit coercion is unsupported`);
	}
	stateId(node) {
		if (ts.isPropertyAccessExpression(node) && !node.questionDotToken && ts.isIdentifier(node.expression) && node.name.text === 'value')
			return this.compiler.stateIds.get(node.expression.text);
	}
	readTarget(node) {
		const stateId = this.stateId(node);
		if (stateId !== undefined) { const result = this.register(node); this.emit(OP.LOAD_STATE, result, stateId); return result; }
		if (ts.isIdentifier(node)) { const local = this.local(node.text); if (local) { const result = this.register(node); this.emit(OP.MOVE, result, local.register); return result; } }
		this.fail(node, 'Only local scalar variables and state.value can be read');
	}
	writeTarget(node, value) {
		if (this.pure) this.fail(node, 'Reactive bindings cannot modify state or local variables');
		const stateId = this.stateId(node);
		if (stateId !== undefined) { this.emit(OP.STORE_STATE, value, stateId); return; }
		if (ts.isIdentifier(node)) {
			const local = this.local(node.text);
			if (local && local.mutable) { this.emit(OP.MOVE, local.register, value); return; }
		}
		this.fail(node, 'Assignment requires a mutable local variable or state.value');
	}
	expression(node) {
		node = unwrap(node);
		if (ts.isNumericLiteral(node) || ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) ||
			[ts.SyntaxKind.TrueKeyword, ts.SyntaxKind.FalseKeyword, ts.SyntaxKind.NullKeyword].includes(node.kind))
			return this.loadConstant(this.compiler.literal(node), node);
		if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) return this.readTarget(node);
		if (ts.isTemplateExpression(node)) {
			let result = this.loadConstant(node.head.text, node);
			for (const span of node.templateSpans) {
				const value = this.expression(span.expression), text = this.register(span);
				this.emit(OP.TEXT, text, value);
				const combined = this.register(span); this.emit(OP.ADD, combined, result, text); result = combined;
				const tail = this.loadConstant(span.literal.text, span), full = this.register(span);
				this.emit(OP.ADD, full, result, tail); result = full;
			}
			return result;
		}
		if (ts.isConditionalExpression(node)) {
			this.assertType(node.condition, 'boolean');
			const condition = this.expression(node.condition), result = this.register(node);
			const branch = this.emit(OP.JUMP_FALSE, condition);
			this.emit(OP.MOVE, result, this.expression(node.whenTrue));
			const end = this.emit(OP.JUMP); this.patch(branch);
			this.emit(OP.MOVE, result, this.expression(node.whenFalse)); this.patch(end); return result;
		}
		if (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) {
			const op = node.operator;
			if ([ts.SyntaxKind.PlusPlusToken, ts.SyntaxKind.MinusMinusToken].includes(op)) {
				this.assertType(node.operand, 'number');
				const old = this.readTarget(unwrap(node.operand)), one = this.loadConstant(1, node), updated = this.register(node);
				this.emit(op === ts.SyntaxKind.PlusPlusToken ? OP.ADD : OP.SUB, updated, old, one);
				this.writeTarget(unwrap(node.operand), updated); return ts.isPostfixUnaryExpression(node) ? old : updated;
			}
			if (![ts.SyntaxKind.MinusToken, ts.SyntaxKind.PlusToken, ts.SyntaxKind.ExclamationToken].includes(op)) this.fail(node, 'Unsupported unary operator');
			this.assertType(node.operand, op === ts.SyntaxKind.ExclamationToken ? 'boolean' : 'number');
			const operand = this.expression(node.operand);
			if (op === ts.SyntaxKind.PlusToken) return operand;
			const result = this.register(node); this.emit(op === ts.SyntaxKind.MinusToken ? OP.NEG : OP.NOT, result, operand); return result;
		}
		if (ts.isBinaryExpression(node)) return this.binary(node);
		this.fail(node, `Unsupported expression: ${ts.SyntaxKind[node.kind]}`);
	}
	binary(node) {
		const kind = node.operatorToken.kind;
		if (kind === ts.SyntaxKind.EqualsToken) { const value = this.expression(node.right); this.writeTarget(unwrap(node.left), value); return value; }
		const arithmetic = new Map([[ts.SyntaxKind.PlusToken, OP.ADD], [ts.SyntaxKind.MinusToken, OP.SUB],
			[ts.SyntaxKind.AsteriskToken, OP.MUL], [ts.SyntaxKind.SlashToken, OP.DIV], [ts.SyntaxKind.PercentToken, OP.MOD]]);
		const compound = new Map([[ts.SyntaxKind.PlusEqualsToken, OP.ADD], [ts.SyntaxKind.MinusEqualsToken, OP.SUB],
			[ts.SyntaxKind.AsteriskEqualsToken, OP.MUL], [ts.SyntaxKind.SlashEqualsToken, OP.DIV], [ts.SyntaxKind.PercentEqualsToken, OP.MOD]]);
		if ([ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken].includes(kind)) {
			this.assertType(node.left, 'boolean'); this.assertType(node.right, 'boolean');
			const left = this.expression(node.left), result = this.register(node); this.emit(OP.MOVE, result, left);
			if (kind === ts.SyntaxKind.AmpersandAmpersandToken) {
				const end = this.emit(OP.JUMP_FALSE, left); this.emit(OP.MOVE, result, this.expression(node.right)); this.patch(end);
			} else {
				const rhs = this.emit(OP.JUMP_FALSE, left), end = this.emit(OP.JUMP); this.patch(rhs);
				this.emit(OP.MOVE, result, this.expression(node.right)); this.patch(end);
			}
			return result;
		}
		let opcode = arithmetic.get(kind) ?? compound.get(kind);
		const equality = kind === ts.SyntaxKind.EqualsEqualsEqualsToken || kind === ts.SyntaxKind.ExclamationEqualsEqualsToken;
		const reverse = kind === ts.SyntaxKind.GreaterThanToken || kind === ts.SyntaxKind.GreaterThanEqualsToken;
		if (equality) opcode = OP.EQ;
		else if ([ts.SyntaxKind.LessThanToken, ts.SyntaxKind.GreaterThanToken].includes(kind)) opcode = OP.LT;
		else if ([ts.SyntaxKind.LessThanEqualsToken, ts.SyntaxKind.GreaterThanEqualsToken].includes(kind)) opcode = OP.LE;
		if (opcode === undefined) this.fail(node, `Unsupported binary operator ${node.operatorToken.getText()}`);
		if (opcode !== OP.ADD && opcode !== OP.EQ) { this.assertType(node.left, 'number'); this.assertType(node.right, 'number'); }
		const left = this.expression(node.left), right = this.expression(node.right), result = this.register(node);
		this.emit(opcode, result, reverse ? right : left, reverse ? left : right);
		if (compound.has(kind)) this.writeTarget(unwrap(node.left), result);
		if (kind === ts.SyntaxKind.ExclamationEqualsEqualsToken) { const inverted = this.register(node); this.emit(OP.NOT, inverted, result); return inverted; }
		return result;
	}
	block(node) { this.scopes.push(new Map()); for (const statement of node.statements) this.statement(statement); this.scopes.pop(); }
	statement(node) {
		if (ts.isBlock(node)) { this.block(node); return; }
		if (ts.isExpressionStatement(node)) { this.expression(node.expression); return; }
		if (ts.isReturnStatement(node)) { this.emit(OP.RETURN, node.expression ? this.expression(node.expression) : this.loadConstant(null, node)); return; }
		if (ts.isEmptyStatement(node)) return;
		if (ts.isVariableStatement(node)) {
			if (!(node.declarationList.flags & (ts.NodeFlags.Const | ts.NodeFlags.Let))) this.fail(node, 'Use let or const for local variables');
			for (const declaration of node.declarationList.declarations) {
				if (!ts.isIdentifier(declaration.name) || !declaration.initializer) this.fail(declaration, 'Local variables need a scalar initializer and simple name');
				const name = declaration.name.text;
				if (this.compiler.stateIds.has(name) || this.compiler.imports.has(name)) this.fail(declaration, 'Locals cannot shadow state or widget imports');
				const value = this.expression(declaration.initializer), register = this.register(declaration); this.emit(OP.MOVE, register, value);
				this.scopes.at(-1).set(name, { register, mutable: !(node.declarationList.flags & ts.NodeFlags.Const) });
			}
			return;
		}
		if (ts.isIfStatement(node)) {
			this.assertType(node.expression, 'boolean'); const condition = this.expression(node.expression), branch = this.emit(OP.JUMP_FALSE, condition);
			this.statement(node.thenStatement);
			if (node.elseStatement) { const end = this.emit(OP.JUMP); this.patch(branch); this.statement(node.elseStatement); this.patch(end); }
			else this.patch(branch);
			return;
		}
		if (ts.isWhileStatement(node)) {
			const start = this.instructions.length;
			this.assertType(node.expression, 'boolean'); const condition = this.expression(node.expression), exit = this.emit(OP.JUMP_FALSE, condition);
			this.statement(node.statement); this.emit(OP.JUMP, 0, 0, start); this.patch(exit); return;
		}
		this.fail(node, `Unsupported statement: ${ts.SyntaxKind[node.kind]}`);
	}
}

function unwrap(node) { while (ts.isParenthesizedExpression(node)) node = node.expression; return node; }

function jsxText(text) {
	const lines = text.replace(/\r/g, '').split('\n');
	const result = [];
	for (let index = 0; index < lines.length; index++) {
		let line = lines[index].replace(/\t/g, ' ');
		if (index !== 0) line = line.trimStart();
		if (index !== lines.length - 1) line = line.trimEnd();
		if (line) result.push(line);
	}
	return result.join(' ');
}

function decodeEntities(text, node, compiler) {
	const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
	return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z][a-z0-9]+);/gi, (match, entity) => {
		if (Object.hasOwn(entities, entity)) return entities[entity];
		if (entity.startsWith('#')) {
			const code = /^#x/i.test(entity) ? Number.parseInt(entity.slice(2), 16) : Number(entity.slice(1));
			if (code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)) return String.fromCodePoint(code);
		}
		compiler.fail(node, `Unsupported JSX entity ${match}`);
	});
}
