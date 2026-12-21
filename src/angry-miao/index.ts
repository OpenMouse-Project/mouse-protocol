/**
 * Angry Miao mice. `shared.ts` holds what every model has in common; each
 * wire protocol has its own codec: `am30.ts` for the Infinity .100 (Yichip),
 * `am35.ts` for the Infinity .97 and .100R2 (Airoha RACE).
 */
export * from "./shared.ts";
export * from "./am30.ts";
export * from "./am35.ts";
