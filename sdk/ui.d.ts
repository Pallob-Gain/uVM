// uVM prototype API declarations. A project license has not yet been selected.

declare namespace JSX {
	interface Element { readonly __uvmElement: unique symbol }
	interface ElementChildrenAttribute { children: unknown }
}

declare module '@uvm/ui' {
	export interface State<T> { value: T }
	export function state(value: number): State<number>;
	export function state(value: string): State<string>;
	export function state(value: boolean): State<boolean>;
	export function state(value: null): State<null>;
	export interface Style {
		flex?: number;
		flexDirection?: 'row' | 'column';
		alignItems?: 'flex-start' | 'center' | 'flex-end' | 'stretch';
		justifyContent?: 'flex-start' | 'center' | 'flex-end';
		backgroundColor?: string;
		color?: string;
		fontSize?: number;
		padding?: number;
		gap?: number;
		width?: number;
		height?: number;
	}
	export function View(props: { style?: Style; children?: unknown }): JSX.Element;
	export function Text(props: { style?: Style; children?: unknown }): JSX.Element;
	export function Button(props: { style?: Style; onClick?: () => void; children?: unknown }): JSX.Element;
}
