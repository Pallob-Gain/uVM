// uVM reusable application helpers. Project license not yet selected.
import { toggle, type GpioOutput } from '@uvm/hardware';

export function label(changes: number): string {
	return 'Changes: ' + changes;
}

export function toggleAndRead(pin: GpioOutput): boolean {
	toggle(pin);
	return pin.read();
}
