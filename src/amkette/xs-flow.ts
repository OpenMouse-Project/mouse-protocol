/**
 * Amkette XS Flow (first generation, Bluetooth name "AMK XS Flow1"). A different
 * chip from the XS Flow 2 Speed in `xs.ts`, with no Amkette configurator. Only
 * what one owned unit's receiver sent unprompted is known; apart from one write
 * probe that changed nothing, it was only listened to. See `docs/amkette-xs-flow-1.md`.
 */

export const AMKETTE_XS_FLOW_VENDOR_ID = 0x32c2;
/** The 2.4 GHz receiver ("2.4G Wireless"). */
export const AMKETTE_XS_FLOW_RECEIVER_PRODUCT_ID = 0x0066;
/** The mouse itself over Bluetooth LE: pointer only, no vendor collection, so no DPI events. */
export const AMKETTE_XS_FLOW_BLUETOOTH_PRODUCT_ID = 0x6621;
export const AMKETTE_XS_FLOW_USAGE_PAGE = 0xffb5;
export const AMKETTE_XS_FLOW_USAGE = 0x01;
/** 7-byte input (and output) report on the vendor collection. */
export const AMKETTE_XS_FLOW_REPORT_ID = 0xb5;
/** First body byte of the report sent on each DPI-button press. */
export const AMKETTE_XS_FLOW_DPI_EVENT = 0x66;
/** The fixed stages the DPI button cycles through; stage 2 (1600) is the default. */
export const AMKETTE_XS_FLOW_DPI_STAGES: readonly number[] = [400, 800, 1600, 2400, 3200];

/**
 * The DPI stage (0-4) a vendor input report announces, or null for any other
 * report. The body is `66 bc 2f 2c e0 40 NN` without the report id; bytes 1-5
 * look like a link id and are not checked. Body `67 ...` (seen at wake) is not
 * a DPI event.
 */
export function amketteXsFlowDpiStage(reportId: number, body: Uint8Array): number | null {
  if (reportId !== AMKETTE_XS_FLOW_REPORT_ID || body.length < 7 || body[0] !== AMKETTE_XS_FLOW_DPI_EVENT) return null;
  const stage = body[6]!;
  return stage < AMKETTE_XS_FLOW_DPI_STAGES.length ? stage : null;
}
