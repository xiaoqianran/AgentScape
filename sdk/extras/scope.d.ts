export declare function createScope(): {
  own<T extends (() => void) | {dispose():void}>(value:T):T;
  dispose():void;
};
