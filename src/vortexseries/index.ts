/**
 * VortexSeries IGNIX F3 Pro catalogue and protocol exports.
 *
 * The IGNIX F3 Pro uses 0x1d57 Beken PAW3395 firmware with generic USB strings
 * ("BEKEN" / "USB Gaming Mouse" wired on PID 0x211b, and "2.4G Wireless Device"
 * on the shared 0xfa60 receiver). Wired 0x211b is claimed by product ID alone;
 * the shared 0xfa60 receiver is identified by model ID 0xbc in report 0x03
 * notifications (`03 bc 40 ...`). See docs/vortexseries-ignix-f3-pro.md.
 */

export const VORTEXSERIES_OEM_VENDOR_ID = 0x1d57;

export const VORTEXSERIES_IGNIX_F3_PRO_WIRED_PID = 0x211b;
export const VORTEXSERIES_IGNIX_F3_PRO_WIRELESS_PID = 0xfa60;

/**
 * Model ID carried in byte 1 of report 0x03 notifications (`03 bc 40 ...`) and
 * byte 2 of report 0x0b (`0b 08 bc ...`). Verified on live hardware (wired and
 * 2.4 GHz receiver).
 */
export const VORTEXSERIES_IGNIX_F3_PRO_MODEL_ID = 0xbc;

/**
 * VortexSeries product IDs whose firmware reports no brand string. Claimed by
 * ID alone; no other 0x1d57 device in this catalogue uses them.
 */
export const VORTEXSERIES_UNBRANDED_PRODUCT_IDS: ReadonlySet<number> = new Set([
  VORTEXSERIES_IGNIX_F3_PRO_WIRED_PID,
]);

export const VORTEXSERIES_PRODUCT_NAMES: ReadonlyMap<number, string> = new Map([
  [VORTEXSERIES_IGNIX_F3_PRO_WIRED_PID, "VortexSeries IGNIX F3 Pro (Wired)"],
]);

export {
  buildPaw3395ButtonReport,
  buildPaw3395DpiReport,
  buildPaw3395PollingReport,
  buildPaw3395QueryRequest,
  decodePaw3395ButtonReport,
  decodePaw3395DpiReport,
  decodePaw3395DpiStage,
  decodePaw3395PollingReport,
  decodePaw3395ProfileReport,
  decodePaw3395VersionReport,
  encodePaw3395DpiStage,
  nearestPaw3395Dpi,
  paw3395ActionLabel,
  PAW3395_BUTTON_ACTIONS,
  PAW3395_BUTTON_SLOTS,
  PAW3395_DEFAULT_BUTTON_LABELS,
  PAW3395_DPI_DEFAULT_ACTIVE,
  PAW3395_DPI_DEFAULT_COLORS,
  PAW3395_DPI_DEFAULT_STAGES,
  PAW3395_DPI_HIGH_STEP,
  PAW3395_DPI_MAX,
  PAW3395_DPI_MIN,
  PAW3395_DPI_REPORT_ID,
  PAW3395_DPI_STAGE_COUNT,
  PAW3395_DPI_STANDARD_MAX,
  PAW3395_DPI_STEP,
  PAW3395_DPI_VALUES,
  PAW3395_FACTORY_BUTTONS,
  PAW3395_LOD_LEVELS,
  PAW3395_POLLING_RATES_ALL,
  PAW3395_POLLING_RATES_WIRED,
  PAW3395_PROFILE_REPORT_ID,
  type Paw3395DpiConfig,
  type Paw3395DpiReadBack,
  type Paw3395Lod,
  type Paw3395PollingReadBack,
  type Paw3395ProfileReadBack,
  type Paw3395VersionInfo,
} from "../compx/paw3395-config.ts";
