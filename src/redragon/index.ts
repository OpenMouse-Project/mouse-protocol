import { REDRAGON_M612_MODEL } from "./m612.js";
import { REDRAGON_M724_MODEL } from "./m724.js";
import { REDRAGON_M808_MODEL } from "./m808.js";
import { REDRAGON_M901_MODEL } from "./m901.js";
import { REDRAGON_M908_MODEL } from "./m908.js";
import type { RedragonModel } from "./holtek.js";

export interface RedragonProduct {
  model: string;
  name: string;
  transport: "wired";
  /** True only after the exact PID and path were exercised on hardware. */
  verified: boolean;
  /** Onboard DPI stages per profile. */
  stages: number;
  /** Highest DPI RDCfg's slider offers for this product. */
  maxDpi: number;
}

export const REDRAGON_PRODUCTS: ReadonlyMap<number, RedragonProduct> = new Map([
  [0xfc7a, {
    model: "M724",
    name: "K1NG 1K",
    transport: "wired",
    verified: true,
    stages: 5,
    maxDpi: 12400,
  }],
  [0xfc61, {
    model: "M612",
    name: "Predator M612",
    transport: "wired",
    verified: true,
    stages: 5,
    maxDpi: 8000,
  }],
  // M901-K-2 "Perdition4". The generic Holtek codec table tops out at 12400
  // DPI; the product page's higher presets come from the vendor app, which
  // this protocol's captured range does not cover yet.
  [REDRAGON_M901_MODEL.productId, {
    model: "M901",
    name: "M901 Perdition",
    transport: "wired",
    verified: true,
    stages: 5,
    maxDpi: 12400,
  }],
  // M908 Impact: reads, polling, DPI, buttons and lighting exercised on one
  // unit over hidapi and WebHID (docs/redragon-m908-testing.md).
  [REDRAGON_M908_MODEL.productId, {
    model: "M908",
    name: "M908 Impact",
    transport: "wired",
    verified: true,
    stages: 5,
    maxDpi: 12400,
  }],
  // M808 Storm: polling, DPI and lighting exercised on one unit over
  // WebHID (docs/redragon-m808-testing.md).
  [REDRAGON_M808_MODEL.productId, {
    model: "M808",
    name: "M808 Storm",
    transport: "wired",
    verified: true,
    stages: 5,
    maxDpi: 6200,
  }],
]);

export const REDRAGON_PRODUCT_IDS: readonly number[] = [...REDRAGON_PRODUCTS.keys()];

/** Codec differences per Holtek PID. */
export const REDRAGON_MODELS: ReadonlyMap<number, RedragonModel> = new Map([
  [REDRAGON_M724_MODEL.productId, REDRAGON_M724_MODEL],
  [REDRAGON_M612_MODEL.productId, REDRAGON_M612_MODEL],
  [REDRAGON_M901_MODEL.productId, REDRAGON_M901_MODEL],
  [REDRAGON_M908_MODEL.productId, REDRAGON_M908_MODEL],
  [REDRAGON_M808_MODEL.productId, REDRAGON_M808_MODEL],
]);

export * from "./holtek.js";
export * from "./m612.js";
export * from "./m724.js";
export * from "./m808.js";
export * from "./m901.js";
export * from "./m908.js";
export * from "./deprecated.js";
export * from "./m690-pro.js";
export * from "./m719-pro.js";
// Explicit re-exports keep the M913 codecs visible to bundlers that do not
// eagerly resolve the star export from the protocol barrel.
export {
  redragonM913DecodeDpiStage,
  redragonM913EncodeDpiStage,
  redragonM913NearestDpi,
} from "./m719-pro.js";
export * from "./m913-macros.js";

export * from "./m991.js";
export * from "./m933-ult.js";
export * from "./polaris.js";
