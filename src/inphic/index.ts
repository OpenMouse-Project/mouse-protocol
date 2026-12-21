/**
 * INPHIC IN9 (XCTECH 0x248a:0x5b2f 2.4 GHz receiver, model signature "M9094")
 * protocol exports.
 *
 * Shares the 32-byte feature-report 0x0c framing and PMW3325 DPI ladder with
 * `@openmouse/protocol/kmart`. Wired USB (`0x5b2e`) and Bluetooth remain
 * unverified on hardware.
 */
export {
  KMART_VENDOR_ID as INPHIC_IN9_VENDOR_ID,
  KMART_WIRED_PRODUCT_ID as INPHIC_IN9_WIRED_PID,
  KMART_RECEIVER_PRODUCT_ID as INPHIC_IN9_RECEIVER_PID,
  KMART_USAGE_PAGE as INPHIC_IN9_USAGE_PAGE,
  KMART_USAGE as INPHIC_IN9_USAGE,
  KMART_REPORT_ID as INPHIC_IN9_REPORT_ID,
  KMART_REPORT_SIZE as INPHIC_IN9_REPORT_SIZE,
  KMART_COMMAND as INPHIC_IN9_COMMAND,
  KMART_MODEL_INPHIC_IN9 as INPHIC_IN9_MODEL_SIGNATURE,
  KMART_SENSOR_PMW3325 as INPHIC_IN9_SENSOR_PMW3325,
  KMART_PMW3325_DPI_VALUES as INPHIC_IN9_DPI_VALUES,
  KMART_DPI_STAGE_COUNT as INPHIC_IN9_DPI_STAGE_COUNT,
  KMART_POLLING_RATES as INPHIC_IN9_POLLING_RATES,
  KMART_IN9_DEFAULT_STAGES as INPHIC_IN9_DEFAULT_STAGES,
  KMART_IN9_DEFAULT_DPI_COLORS as INPHIC_IN9_DEFAULT_DPI_COLORS,
  KMART_IN9_BREATHING_PALETTE as INPHIC_IN9_BREATHING_PALETTE,
  KMART_IN9_LIGHTING_MODES as INPHIC_IN9_LIGHTING_MODES,
  KMART_IN9_DEFAULT_SLEEP_MINUTES as INPHIC_IN9_DEFAULT_SLEEP_MINUTES,
  KMART_M802_LIGHTING_BRIGHTNESS_LEVELS as INPHIC_IN9_LIGHTING_BRIGHTNESS_LEVELS,
  KMART_M802_LIGHTING_SPEEDS as INPHIC_IN9_LIGHTING_SPEEDS,
  KMART_M802_BUTTON_NAMES as INPHIC_IN9_BUTTON_NAMES,
  KMART_M802_DEFAULT_BUTTONS as INPHIC_IN9_DEFAULT_BUTTONS,
  KMART_IN9_BUTTON_ACTIONS as INPHIC_IN9_BUTTON_ACTIONS,
  kmartRequest as inphicIn9Request,
  kmartPayload as inphicIn9Payload,
  kmartDecodeStatus as inphicIn9DecodeStatus,
  kmartPollingInterval as inphicIn9PollingInterval,
  kmartPollingRate as inphicIn9PollingRate,
  kmartPmw3325DpiCode as inphicIn9DpiCode,
  kmartDpiStagesData as inphicIn9DpiStagesData,
  kmartDpiColorsData as inphicIn9DpiColorsData,
  kmartIn9LightingData as inphicIn9LightingData,
  kmartIn9ButtonActionCode as inphicIn9ButtonActionCode,
  kmartButtonMappingData as inphicIn9ButtonMappingData,
  kmartSleepData as inphicIn9PowerData,
  kmartMotionWakeData as inphicIn9MotionWakeData,
  type KmartIn9LightingMode as InphicIn9LightingMode,
  type KmartM802ButtonName as InphicIn9ButtonName,
  type KmartStatus as InphicIn9Status,
} from "../kmart/index.ts";
