// uVM trusted SDK module and native binding catalog. Project license not selected.
import * as hardware from './hardware/bindings.mjs';
import * as display from './display/bindings.mjs';
import * as system from './system/bindings.mjs';

// Each SDK module contributes its own declarations and build configuration.
// The compiler consumes these tables without a handwritten API-name switch.
const modules = [hardware, display, system];
const collect = key => Object.freeze(modules.flatMap(module => module[key] ?? []));
export const SDK_MODULES = Object.freeze(Object.assign({}, ...modules.map(module => module.SDK_MODULES ?? {})));
export const NATIVE_BINDINGS = collect('NATIVE_BINDINGS');
export const RESOURCE_BINDINGS = collect('RESOURCE_BINDINGS');
export const STATIC_METHOD_BINDINGS = collect('STATIC_METHOD_BINDINGS');
export const STATIC_CALLBACK_BINDINGS = collect('STATIC_CALLBACK_BINDINGS');
