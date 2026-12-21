import type { Constant } from "./facade";
import type { ConstantStore } from "./store";

const stores = new WeakMap<object, ConstantStore>();
let createFacadeFromStore: undefined | ((store: ConstantStore) => Constant);

export function registerConstantStore(constant: object, store: ConstantStore): void {
	stores.set(constant, store);
}

export function registerConstantFacadeFactory(factory: (store: ConstantStore) => Constant): void {
	createFacadeFromStore = factory;
}

export function getConstantStore<T extends object>(constant: Constant<T>): ConstantStore<T> {
	const store = stores.get(constant);
	if (store === undefined) {
		error("Constant facade has no internal store registration.");
	}

	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- each facade is registered with its own generic store
	return store as ConstantStore<T>;
}

export function wrapConstantStore<T extends object>(store: ConstantStore<T>): Constant<T> {
	if (createFacadeFromStore === undefined) {
		error("Constant facade factory is not registered.");
	}

	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the factory preserves the wrapped store's generic parameter
	return createFacadeFromStore(store) as Constant<T>;
}
