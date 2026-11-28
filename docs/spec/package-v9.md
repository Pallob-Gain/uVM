# Source functions and native bindings: package v9

Status: experimental uVM desktop contract. This extends [package v8](package-v8.md) with ordinary callable functions, opaque GPIO handles, and versioned native imports. Earlier packages keep their encodings and remain loadable. The compiler selects UVM9 when emitting a source-function call, a materialized GPIO handle, or a native import. Direct static GPIO operations can retain their older instruction encoding.

## Header and tables

The 16-byte header uses magic `UVM9`, format version 9, native ABI 9, payload length, and CRC-32/ISO-HDLC. The payload contains the complete UVM8 table sequence, including empty tables, then appends:

| Field | Encoding |
| --- | --- |
| Callable count | u16 |
| Each callable | u16 function ID, u8 arity |
| Native import count | u16, at most 64 |
| Each native import | u32 UTF-8 name byte length, name bytes, u16 binding version |

Callable IDs refer to the existing function table and must be unique. Arity is 0..32 and cannot exceed the function's register count. Callable functions cannot also serve as startup, text/property binding, UI event, or UART callback roots. Parameters initialize the first arity registers; remaining registers begin uninitialized. The existing function count, instruction, register, package, and asset limits remain in force.

Native names are at most 128 UTF-8 bytes. Duplicate imports and unknown names or versions are rejected before execution. Initial bindings are:

| Name | Version | Arguments | Result | Effect |
| --- | --- | --- | --- | --- |
| `uvm.gpio.read` | 1 | GPIO handle | Boolean | Hardware read |
| `uvm.gpio.write` | 1 | Output GPIO handle, Boolean | Internal Null (`void` in TypeScript) | Hardware write |

The import table binds package names to the runtime registry. Its indices are not native pointers or stable operation IDs across packages.

Hosts may additionally provide a trusted registry of linked native library bindings before decoding. External names, versions, argument types, result types, and cleanup functions come from that registry; unknown imports still fail before startup. This extends the recognized bindings without changing UVM9 bytes or legacy readers. See [native library ABI v1](native-library-abi-v1.md) for registry bounds, borrowed/copy ownership, and fatal native failure behavior.

## Instructions

Instructions retain the eight-byte `u8 opcode, u8 A, u16 B, u32 C` layout.

| Opcode | Name | A | B | C |
| --- | --- | --- | --- | --- |
| 33 | CALL | Result register | Callable function ID | Packed argument window |
| 34 | GPIO_HANDLE | Result register | Declared GPIO resource index | Zero |
| 35 | NATIVE_CALL | Result register | Native import table index | Packed argument window |

Argument windows encode `(argumentCount << 16) | firstArgumentRegister`. A zero-argument call requires C=0. The count must exactly match the callable or binding arity, stay within 32, and refer to initialized contiguous registers inside the calling function. The compiler snapshots arguments in source evaluation order into this window. A result register may overlap the window because arguments are read before the result is assigned.

A successful CALL places the callee's RETURN value in A and resumes after CALL. Void/fallthrough functions return the existing internal Null value; this is not general JavaScript `undefined` support. On an explicit throw, the caller's result register is not assigned. Definite-initialization validation propagates the pre-call state along exceptional edges, with only the handler's catch register newly initialized.

## Frames, exceptions, and limits

The VM uses an explicit frame stack, with at most 32 active frames including the root. Each frame retains its function, instruction position, registers, and return destination. Calls share the root's instruction budget; entering a helper does not reset it. The existing 4 MiB live-value payload limit includes strings, Error messages, and buffer aliases in state and active/suspended frames. Argument copies are checked against this bound before allocation. Fixed register/frame storage is bounded separately by at most 256 registers per function and 32 frames; the payload limit is not a total process-memory measurement.

Explicit throws first search handlers in the current function. When none matches, the VM unwinds a frame and searches the caller at the CALL instruction's position. Existing compiler lowering therefore runs enclosing `finally` blocks for normal returns, caught throws, and rethrows across calls. Fatal VM errors, native contract violations, depth limits, instruction exhaustion, and allocation limits bypass application catch/finally and follow the existing panic/cleanup/reset path.

## Opaque GPIO values

GPIO_HANDLE materializes an identity for a statically declared resource. Repeated materialization of the same resource compares equal. Handles can be passed to or returned from source functions and used by registered GPIO methods. They cannot be constructed from numbers or arbitrary application objects. Writes additionally require an output resource and a Boolean value.

The runtime owns identities for each application mount. Native calls verify identity against that mount's resource registry; reset/disposal replaces or releases the registry. Handles cannot be stored in scalar state. Resource setup remains static, and UVM9 does not add runtime resource creation, general object allocation, or GPIO interrupts.

## Reactive bindings

Bindings may call pure source helpers. The compiler and package verifier follow reachable call edges, including cycles, and reject transitive effects: hardware operations, handle materialization, logging, state writes, Error construction, exception handlers/throws, or callback-context acquisition. Local scalar assignments inside helpers are allowed. State reads through calls contribute to the binding's normal dynamic dependency set. All calls share its existing execution budget.

## Metadata

UVM9 description responses add these fields; older description shapes remain unchanged:

```json
{
	"callables": [{ "function": 2, "arity": 1 }],
	"nativeImports": [{ "name": "uvm.gpio.read", "version": 1 }]
}
```

The compiler's source restrictions and SDK migration boundary are documented in the [modules guide](../modules-guide.md).
