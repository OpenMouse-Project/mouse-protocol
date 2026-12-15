/*
 * Redragon M908 Impact (`04d9:fc4d`, bcdDevice 0x0152): a Holtek RDCfg OEM
 * mouse in the same family as the M612/M724/M901.
 *
 * Read over WebHID/hidapi on 2026-12-14 (one unit, factory firmware; dump in
 * captures/redragon-m908/memory-dump.hex). Wire captures of the vendor app
 * are in mouse-protocol issue #295. Findings:
 *
 * - The `F2` read works even though the vendor app never uses it. Like the
 *   M901, the answer's byte 3 is `0x60 + addressHigh`.
 * - Polling, profile select, the DPI stage slots and the profile stride
 *   (`0xC0`) are the shared Holtek layout.
 * - DPI codes are the M724 `0xCFF` table: the factory stages are
 *   `0x0b 0x16 0x2d 0x43 0x8c`, and the vendor app wrote 400 -> 9,
 *   800 -> 18, 3200 -> 72 and 6400 -> 72 range 1.
 * - Buttons: 18 physical slots at `+0x00..+0x44` plus wheel up/down at
 *   `+0x58/+0x5c`. Factory values are L, R, middle, fire (`99 81 03`),
 *   DPI up, DPI down, then the 12 side keys as SINGLE KEY `90 00 usage`
 *   (1-0, keypad +, keypad -). Slots `+0x48` (`84`) and `+0x4c` (`8d`) are
 *   populated but not tied to a physical button, so they are not offered.
 * - Lighting is per profile, one 8-byte block at `0x448 + 8p` like the
 *   M724: `[flag, R, G, B, mode, speed, kind, 02]`. Each vendor-app effect
 *   was applied on hardware and read back: Full lighted 01/02, Breathing
 *   01/04, Rainbow 01/08, Flash 01/10, Wave 02/00 (factory), Go without
 *   trace 06/00, Reactive 07/00, Off 00/00 (mode/kind). The app writes a
 *   colour only for Full lighted and Breathing, speed 04 for animated
 *   effects and 00 for Full lighted and Off, and byte 7 as 02. Mode 03
 *   (not in the app) changes colour on every click, and byte 7 = 01 has
 *   the same effect, so byte 7 is always written as 02.
 */

import { REDRAGON_M612_BUTTON_ACTIONS } from "./m612.js";
import { REDRAGON_M724_DPI_LABELS, redragonM724DecodeDpi, redragonM724EncodeDpi } from "./m724.js";
import { REDRAGON_SINGLE_KEY_ACTION, redragonButtonCodec, type RedragonModel } from "./holtek.js";

export const REDRAGON_M908_PRODUCT_ID = 0xfc4d;
/** This firmware's byte-3 constant in a GET_FEATURE answer (same as the M901). */
export const REDRAGON_M908_REPLY_ADDRESS_BASE = 0x60;

/** Same 0xCFF table as the M724, with the M908 named in range errors. */
export function redragonM908EncodeDpi(dpi: number) {
  const labels = REDRAGON_M724_DPI_LABELS;
  if (!Number.isInteger(dpi) || dpi < labels[0]! || dpi > labels[labels.length - 1]!) {
    throw new Error(`Redragon M908 DPI ${dpi} is outside ${labels[0]}-${labels[labels.length - 1]}.`);
  }
  return redragonM724EncodeDpi(dpi);
}

/** Slot offsets from the profile's button base, in `REDRAGON_M908_BUTTON_NAMES` order. */
export const REDRAGON_M908_BUTTON_OFFSETS = [
  0x00, 0x04, 0x08, 0x0c, 0x10, 0x14,
  0x18, 0x1c, 0x20, 0x24, 0x28, 0x2c, 0x30, 0x34, 0x38, 0x3c, 0x40, 0x44,
  0x58, 0x5c,
] as const;

export const REDRAGON_M908_BUTTON_NAMES = [
  "Left", "Right", "Wheel click", "Fire", "DPI up", "DPI down",
  "Side 1", "Side 2", "Side 3", "Side 4", "Side 5", "Side 6",
  "Side 7", "Side 8", "Side 9", "Side 10", "Side 11", "Side 12",
  "Wheel up", "Wheel down",
] as const;

/**
 * The M612 actions plus media keys. `8e 01 <consumer usage>` was read from
 * this unit's side keys (volume up/down, play/pause, next track); previous
 * track and mute use the same form with their standard consumer usages.
 */
export const REDRAGON_M908_BUTTON_ACTIONS: ReadonlyArray<readonly [string, readonly number[]]> = [
  ...REDRAGON_M612_BUTTON_ACTIONS.filter(([name]) => name !== "Disabled"),
  ["Volume up", [0x8e, 0x01, 0xe9]],
  ["Volume down", [0x8e, 0x01, 0xea]],
  ["Mute", [0x8e, 0x01, 0xe2]],
  ["Play/pause", [0x8e, 0x01, 0xcd]],
  ["Next track", [0x8e, 0x01, 0xb5]],
  ["Previous track", [0x8e, 0x01, 0xb6]],
  ["Disabled", []],
];

const M908_BUTTONS = redragonButtonCodec("M908", REDRAGON_M908_BUTTON_ACTIONS, [REDRAGON_SINGLE_KEY_ACTION, 0x00]);

export const REDRAGON_M908_BUTTON_OPTIONS: readonly string[] = M908_BUTTONS.options;
export const redragonM908EncodeButtonAction = M908_BUTTONS.encode;
export const redragonM908DecodeButtonAction = M908_BUTTONS.decode;

/** The vendor app's effects as `[mode, kind]`, from Apply read-backs (see the header). */
export const REDRAGON_M908_EFFECTS = [
  { name: "Static", mode: 0x01, kind: 0x02, color: true, animated: false },
  { name: "Breathing single", mode: 0x01, kind: 0x04, color: true, animated: true },
  { name: "Spectrum", mode: 0x01, kind: 0x08, color: false, animated: true },
  { name: "Single Flash", mode: 0x01, kind: 0x10, color: false, animated: true },
  { name: "Wave", mode: 0x02, kind: 0x00, color: false, animated: true },
  { name: "Chase", mode: 0x06, kind: 0x00, color: false, animated: true },
  { name: "Reactive", mode: 0x07, kind: 0x00, color: false, animated: true },
  { name: "Off", mode: 0x00, kind: 0x00, color: false, animated: false },
] as const;
/** Speed byte the vendor app writes for animated effects. */
export const REDRAGON_M908_LIGHTING_SPEED = 0x04;
/** The byte-7 value the vendor app always writes. */
export const REDRAGON_M908_LIGHTING_BYTE7 = 0x02;

export const REDRAGON_M908_MODEL: RedragonModel = {
  model: "M908",
  productId: REDRAGON_M908_PRODUCT_ID,
  replyAddressBase: REDRAGON_M908_REPLY_ADDRESS_BASE,
  dpi: {
    labels: REDRAGON_M724_DPI_LABELS,
    step: 100,
    encode: redragonM908EncodeDpi,
    decode: redragonM724DecodeDpi,
  },
  buttons: {
    names: REDRAGON_M908_BUTTON_NAMES,
    offsets: REDRAGON_M908_BUTTON_OFFSETS,
    ...M908_BUTTONS,
  },
  lighting: "profileEffects",
  profileEffects: {
    effects: REDRAGON_M908_EFFECTS,
    defaultSpeed: REDRAGON_M908_LIGHTING_SPEED,
    fixedByte7: REDRAGON_M908_LIGHTING_BYTE7,
  },
};
