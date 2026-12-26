import { RedgearX13HidClient } from "./redgear/hid.ts";
import { AsusHidClient } from "./asus/hid.ts";
import { AtkBitmouseHidClient } from "./atk/bitmouse-hid.ts";
import { AtkHidClient } from "./atk/hid.ts";
import { AttackSharkHidClient } from "./attackshark/hid.ts";
import { AttackSharkCompxHidClient } from "./attackshark/compx-hid.ts";
import { DeluxHidClient } from "./delux/hid.ts";
import { VortexSeriesHidClient } from "./vortexseries/hid.ts";
import { EggOp1HidClient } from "./endgame/egg-op1-hid.ts";
import { EggOtHidClient } from "./endgame/egg-ot-hid.ts";
import { FantechHidClient } from "./fantech/hid.ts";
import { FantechCompxHidClient } from "./fantech/compx-hid.ts";
import { GearHubHidClient } from "./gearhub/hid.ts";
import { GearHubRy6601HidClient } from "./gearhub/ry6601-hid.ts";
import { AngryMiaoAm30HidClient } from "./angry-miao/am30-hid.ts";
import { AngryMiaoAm30R2HidClient, AngryMiaoAm35HidClient } from "./angry-miao/am35-hid.ts";
import { eggWeCreate, eggWeIsSupported, eggWeSupportScore, isEggWeClient, type EggWeHidClient } from "./endgame/egg-we-control.ts";
import { FinalmouseHidClient } from "./finalmouse/hid.ts";
import { Keychron1kHidClient } from "./keychron/mouse-1k-hid.ts";
import { Keychron4kHidClient } from "./keychron/mouse-4k-hid.ts";
import { Keychron8kHidClient } from "./keychron/mouse-8k-hid.ts";
import { Keychron8kNordicHidClient } from "./keychron/mouse-8k-nordic-hid.ts";
import { KeychronNapeHidClient } from "./keychron/nape-hid.ts";
import { LamzuAtlantisHidClient } from "./lamzu-atlantis/hid.ts";
import { ScyroxHidClient } from "./scyrox/hid.ts";
import { EweadnCompxHidClient } from "./eweadn/compx-hid.ts";
import { HatorHidClient } from "./hator/hid.ts";
import { ZaopinHidClient } from "./zaopin/hid.ts";
import { NoirM1NexHidClient } from "./noir/m1-nex-hid.ts";
import { LamzuHidClient } from "./lamzu/hid.ts";
import { LogitechHidppClient } from "./logitech/hidpp.ts";
import { ModdoHidClient } from "./moddo/hid.ts";
import { NinjutsoHidClient } from "./ninjutso/hid.ts";
import { OrbitalHidClient } from "./orbital/hid.ts";
import { DarmosharkHidClient } from "./darmoshark/hid.ts";
import { RawmHidClient } from "./rawm/hid.ts";
import { GravaStarHidClient } from "./gravastar/hid.ts";
import { PulsarHidClient } from "./pulsar/pulsar-hid.ts";
import { PulsarAresonHidClient } from "./pulsar/pulsar-areson-hid.ts";
import { PulsarProHidClient } from "./pulsar/pulsar-pro-hid.ts";
import { PulsarXs1HidClient } from "./pulsar/pulsar-xs1-hid.ts";
import { RazerCobraHidClient } from "./razer/cobra-hid.ts";
import { RazerHidClient } from "./razer/hid.ts";
import { RazerViperHidClient } from "./razer/viper-hid.ts";
import { RazerViperMiniHidClient } from "./razer/viper-mini-hid.ts";
import { RazerNagaHidClient } from "./razer/naga-hid.ts";
import { RazerViperV4ProHidClient } from "./razer/viper-v4-pro-hid.ts";
import { TeevolutionHidClient } from "./teevolution/hid.ts";
import { VgnF2HidClient } from "./vgn/hid.ts";
import { KmartHidClient } from "./kmart/hid.ts";
import { EightBitDoHidClient } from "./8bitdo/hid.ts";
import { VaxeeHidClient } from "./vaxee/hid.ts";
import { WallhackKeyboardHidClient } from "./wallhack/keyboard-hid.ts";
import { WallhackMouseHidClient } from "./wallhack/mouse-hid.ts";
import { WLMouseHidClient } from "./wlmouse/hid.ts";
import { WLMouseBeastX4kHidClient } from "./wlmouse/beast-x-4k-hid.ts";
import { WootingHidClient } from "./wooting/hid.ts";
import { ZaunkoenigHidClient } from "./zaunkoenig/hid.ts";
import { CorsairHidClient } from "./corsair/hid.ts";
import { CorsairBragiHidClient } from "./corsair/bragi-hid.ts";
import { GWolvesHidClient } from "./gwolves/hid.ts";
import { GWolvesXviHidClient } from "./gwolves/xvi-hid.ts";
import { GWolvesXviNewHidClient } from "./gwolves/xvi-new-hid.ts";
import { SteelSeriesRival3HidClient } from "./steelseries/hid.ts";
import { SteelSeriesRival100HidClient } from "./steelseries/rival-100-hid.ts";
import { SteelSeriesRival110HidClient } from "./steelseries/rival-110-hid.ts";
import { SteelSeriesRival300HidClient } from "./steelseries/rival-300-hid.ts";
import { SteelSeriesAerox3HidClient } from "./steelseries/aerox3-hid.ts";
import { SteelSeriesAerox3WirelessHidClient } from "./steelseries/aerox3-wireless-hid.ts";
import { SteelSeriesRival3WirelessHidClient } from "./steelseries/rival3-wireless-hid.ts";
import { SteelSeriesAerox5HidClient } from "./steelseries/aerox5-hid.ts";
import { SteelSeriesAerox5WirelessHidClient } from "./steelseries/aerox5-wireless-hid.ts";
import { SteelSeriesRival650HidClient } from "./steelseries/rival650-hid.ts";
import { SteelSeriesRival600HidClient } from "./steelseries/rival-600-hid.ts";
import { SteelSeriesAerox9WirelessHidClient } from "./steelseries/aerox9-wireless-hid.ts";
import { SteelSeriesRival310HidClient } from "./steelseries/rival310-hid.ts";
import { SteelSeriesPrimePlusHidClient } from "./steelseries/prime-plus-hid.ts";
import { SteelSeriesPrimeMiniWirelessHidClient } from "./steelseries/prime-mini-wireless-hid.ts";
import { SteelSeriesPrimeMiniHidClient } from "./steelseries/prime-mini-hid.ts";
import { SteelSeriesSenseiTenHidClient } from "./steelseries/sensei-ten-hid.ts";
import { SteelSeriesSenseiRivalProHidClient } from "./steelseries/sensei-rival-pro-hid.ts";
import { SteelSeriesSensei310HidClient } from "./steelseries/sensei-310-hid.ts";
import { SteelSeriesRival5HidClient } from "./steelseries/rival-5-hid.ts";
import { SteelSeriesRival3Gen2HidClient } from "./steelseries/rival-3-v2-hid.ts";
import { SteelSeriesRival3WirelessV2HidClient } from "./steelseries/rival-3-wireless-v2-hid.ts";
import { SteelSeriesAerox3WirelessGen2HidClient } from "./steelseries/aerox-3-wireless-gen2-hid.ts";
import { SteelSeriesSenseiRawHidClient } from "./steelseries/sensei-raw-hid.ts";
import { GloriousHidClient } from "./glorious/hid.ts";
import { GloriousClassicHidClient } from "./glorious/classic-hid.ts";
import { GloriousCore2HidClient } from "./glorious/core2-hid.ts";
import { GloriousSinowealthHidClient } from "./glorious/sinowealth-hid.ts";
import { GloriousModelIHidClient } from "./glorious/model-i-hid.ts";
import { MchoseHidClient } from "./mchose/hid.ts";
import { MchoseDockHidClient } from "./mchose/dock-hid.ts";
import { MchoseA5ProMaxHidClient } from "./mchose/a5-gen1-hid.ts";
import { KsnakeHidClient } from "./ksnake/hid.ts";
import { isAjazzAj139V2McDevice, isNoirM2NexDevice } from "../ksnake/index.ts";
import { MicrosoftHidClient } from "./microsoft/hid.ts";
import { MotospeedHidClient } from "./motospeed/hid.ts";
import { DareuHidClient } from "./dareu/hid.ts";
import { RedragonHidClient } from "./redragon/hid.ts";
import { UtechsmartVenusHidClient } from "./utechsmart/hid.ts";
import { AulaSc380ProHidClient } from "./aula/hid.ts";
import { AulaSc590ProHidClient } from "./aula/sc590-pro-hid.js";
import { RedragonM690ProHidClient } from "./redragon/m690-pro-hid.ts";
import { RedragonM719ProHidClient } from "./redragon/m719-pro-hid.ts";
import { RedragonCompxHidClient } from "./redragon/m933-ult-hid.ts";
import { FaterHidClient } from "./fater/hid.ts";
import { ThermaltakeHidClient, thermaltakeChannel } from "./thermaltake/hid.ts";
import { IncottHidClient } from "./incott/hid.ts";
import { HyperXHidClient } from "./hyperx/hid.ts";
import { HyperXUniversalHidClient } from "./hyperx/universal-hid.js";
import { MchoseV3HidClient } from "./mchose/v3-hid.ts";
import { KyuProMx1Client } from "./ryunix/kyu-pro-mx1-hid.ts";
import { AmketteXsHidClient } from "./amkette/xs-hid.ts";
import { AmketteXsFlowHidClient } from "./amkette/xs-flow-hid.ts";
import { BytechHidClient } from "./bytech/hid.ts";
import { RapooHidClient } from "./rapoo/hid.ts";
import { RapooMt760HidClient } from "./rapoo/mt760-hid.ts";
import { RapooVt2HidClient } from "./rapoo/vt2-hid.ts";
import { CoolerMasterHidClient } from "./coolermaster/hid.ts";
import { CoolerMasterMm712HidClient } from "./coolermaster/mm712-hid.ts";
import { AjazzHidClient } from "./ajazz/hid.ts";
import { AjazzAj200pHidClient } from "./ajazz/aj200p-hid.ts";
import { AjazzAj139BluetoothHidClient } from "./ajazz/aj139-bluetooth-hid.ts";
import { AjazzAk820HidClient } from "./ajazz/ak820-hid.ts";
import { RoccatHidClient } from "./roccat/hid.ts";
import { RoccatKoneXpHidClient } from "./roccat/kone-xp-hid.ts";
import { HitscanHidClient } from "./hitscan/hid.ts";
import { LeobogGm3HidClient } from "./leobog/hid.ts";
import { Sinowealth520HidClient } from "./sinowealth-520/hid.ts";
import { HitscanXviHidClient } from "./hitscan/xvi-hid.ts";
import { PwnageHidClient } from "./pwnage/hid.ts";
import { BloodyHidClient } from "./bloody/hid.ts";
import { InstantA825HidClient } from "./instant/a825-hid.ts";
import { XiaomiHidClient } from "./xiaomi/hid.ts";
import { HuaweiHidClient } from "./huawei/hid.ts";
import { A4techHidClient } from "./a4tech/a4tech-hid.ts";
import { HecateG3mProHidClient } from "./hecate/g3m-pro-hid.js";

export type PulsarClient = PulsarHidClient | PulsarProHidClient | PulsarXs1HidClient;
export type SupportedClient = DarmosharkHidClient | RawmHidClient | MotospeedHidClient | LogitechHidppClient | PulsarClient | EggOp1HidClient | EggOtHidClient | EggWeHidClient | FinalmouseHidClient | WLMouseHidClient | WLMouseBeastX4kHidClient | LamzuHidClient | LamzuAtlantisHidClient | OrbitalHidClient | RazerHidClient | RazerViperHidClient | RazerViperMiniHidClient | RazerViperV4ProHidClient | RazerCobraHidClient | TeevolutionHidClient | AtkHidClient | AtkBitmouseHidClient | VgnF2HidClient | VaxeeHidClient | Keychron8kHidClient | Keychron1kHidClient | Keychron4kHidClient | Keychron8kNordicHidClient | KeychronNapeHidClient | ModdoHidClient | NinjutsoHidClient | ZaunkoenigHidClient | CorsairHidClient | CorsairBragiHidClient | AttackSharkHidClient | AttackSharkCompxHidClient | EweadnCompxHidClient | FantechHidClient | GearHubHidClient | GearHubRy6601HidClient | WootingHidClient | WallhackMouseHidClient | WallhackKeyboardHidClient | GWolvesHidClient | GWolvesXviHidClient | GWolvesXviNewHidClient | SteelSeriesRival3HidClient | SteelSeriesAerox3HidClient | SteelSeriesAerox3WirelessHidClient | SteelSeriesRival3WirelessHidClient | SteelSeriesAerox5HidClient | SteelSeriesAerox5WirelessHidClient | SteelSeriesRival650HidClient | SteelSeriesAerox9WirelessHidClient | SteelSeriesRival310HidClient | SteelSeriesPrimePlusHidClient | SteelSeriesPrimeMiniWirelessHidClient | SteelSeriesSenseiTenHidClient | SteelSeriesSenseiRivalProHidClient | SteelSeriesSensei310HidClient | SteelSeriesPrimeMiniHidClient | SteelSeriesRival5HidClient | SteelSeriesRival3Gen2HidClient | SteelSeriesRival3WirelessV2HidClient | SteelSeriesAerox3WirelessGen2HidClient | SteelSeriesRival600HidClient | SteelSeriesRival100HidClient | SteelSeriesRival110HidClient | SteelSeriesRival300HidClient | SteelSeriesSenseiRawHidClient | GloriousHidClient | GloriousClassicHidClient | GloriousCore2HidClient | GloriousSinowealthHidClient | GloriousModelIHidClient | MchoseHidClient | MchoseDockHidClient | MchoseA5ProMaxHidClient | KsnakeHidClient | MicrosoftHidClient | DareuHidClient | RedragonHidClient | UtechsmartVenusHidClient | RedragonM690ProHidClient | RedragonM719ProHidClient | IncottHidClient | HyperXHidClient | HyperXUniversalHidClient | MchoseV3HidClient | AsusHidClient | KyuProMx1Client | AmketteXsHidClient | AmketteXsFlowHidClient | DeluxHidClient | VortexSeriesHidClient | BytechHidClient | RapooHidClient | FaterHidClient | CoolerMasterHidClient | AjazzHidClient | AjazzAj200pHidClient | AjazzAj139BluetoothHidClient | AjazzAk820HidClient | ScyroxHidClient | ZaopinHidClient | HitscanHidClient | RoccatHidClient | RoccatKoneXpHidClient | ThermaltakeHidClient | RedgearX13HidClient | AulaSc380ProHidClient | AulaSc590ProHidClient | InstantA825HidClient | XiaomiHidClient | HuaweiHidClient | LeobogGm3HidClient | Sinowealth520HidClient | KmartHidClient | EightBitDoHidClient | A4techHidClient | HecateG3mProHidClient | AngryMiaoAm30HidClient | AngryMiaoAm35HidClient | AngryMiaoAm30R2HidClient | BloodyHidClient | CoolerMasterMm712HidClient | RapooVt2HidClient | PwnageHidClient;
export type SupportedClient = DarmosharkHidClient | RawmHidClient | MotospeedHidClient | LogitechHidppClient | PulsarClient | EggOp1HidClient | EggOtHidClient | EggWeHidClient | FinalmouseHidClient | WLMouseHidClient | WLMouseBeastX4kHidClient | LamzuHidClient | LamzuAtlantisHidClient | OrbitalHidClient | RazerHidClient | RazerViperHidClient | RazerViperMiniHidClient | RazerViperV4ProHidClient | RazerCobraHidClient | TeevolutionHidClient | AtkHidClient | AtkBitmouseHidClient | VgnF2HidClient | VaxeeHidClient | Keychron8kHidClient | Keychron1kHidClient | Keychron4kHidClient | Keychron8kNordicHidClient | KeychronNapeHidClient | ModdoHidClient | NinjutsoHidClient | ZaunkoenigHidClient | CorsairHidClient | CorsairBragiHidClient | AttackSharkHidClient | AttackSharkCompxHidClient | FantechHidClient | GearHubHidClient | GearHubRy6601HidClient | WootingHidClient | WallhackMouseHidClient | WallhackKeyboardHidClient | GWolvesHidClient | GWolvesXviHidClient | GWolvesXviNewHidClient | SteelSeriesRival3HidClient | SteelSeriesAerox3HidClient | SteelSeriesAerox3WirelessHidClient | SteelSeriesRival3WirelessHidClient | SteelSeriesAerox5HidClient | SteelSeriesAerox5WirelessHidClient | SteelSeriesRival650HidClient | SteelSeriesAerox9WirelessHidClient | SteelSeriesRival310HidClient | SteelSeriesPrimePlusHidClient | SteelSeriesPrimeMiniWirelessHidClient | SteelSeriesSenseiTenHidClient | SteelSeriesSenseiRivalProHidClient | SteelSeriesSensei310HidClient | SteelSeriesPrimeMiniHidClient | SteelSeriesRival5HidClient | SteelSeriesRival3Gen2HidClient | SteelSeriesRival3WirelessV2HidClient | SteelSeriesAerox3WirelessGen2HidClient | SteelSeriesRival600HidClient | SteelSeriesRival100HidClient | SteelSeriesRival110HidClient | SteelSeriesRival300HidClient | SteelSeriesSenseiRawHidClient | GloriousHidClient | GloriousClassicHidClient | GloriousCore2HidClient | GloriousSinowealthHidClient | GloriousModelIHidClient | MchoseHidClient | MchoseDockHidClient | MchoseA5ProMaxHidClient | KsnakeHidClient | MicrosoftHidClient | DareuHidClient | RedragonHidClient | UtechsmartVenusHidClient | RedragonM690ProHidClient | RedragonM719ProHidClient | IncottHidClient | HyperXHidClient | HyperXUniversalHidClient | MchoseV3HidClient | AsusHidClient | KyuProMx1Client | AmketteXsHidClient | AmketteXsFlowHidClient | DeluxHidClient | VortexSeriesHidClient | BytechHidClient | RapooHidClient | RapooMt760HidClient | FaterHidClient | CoolerMasterHidClient | AjazzHidClient | AjazzAj200pHidClient | AjazzAj139BluetoothHidClient | AjazzAk820HidClient | ScyroxHidClient | HatorHidClient | ZaopinHidClient | HitscanHidClient | RoccatHidClient | RoccatKoneXpHidClient | ThermaltakeHidClient | RedgearX13HidClient | AulaSc380ProHidClient | AulaSc590ProHidClient | InstantA825HidClient | XiaomiHidClient | HuaweiHidClient | LeobogGm3HidClient | Sinowealth520HidClient | KmartHidClient | EightBitDoHidClient | A4techHidClient | HecateG3mProHidClient | AngryMiaoAm30HidClient | AngryMiaoAm35HidClient | AngryMiaoAm30R2HidClient | BloodyHidClient | CoolerMasterMm712HidClient | RapooVt2HidClient | PwnageHidClient;
export interface DeviceDriver {
  brand: string;
  supports(device: HIDDevice): boolean;
  create(device: HIDDevice): SupportedClient | null;
  score(device: HIDDevice): number;
}

export const DEVICE_DRIVERS: readonly DeviceDriver[] = [
  { brand: "Pwnage", supports: (device) => PwnageHidClient.isSupported(device), create: (device) => new PwnageHidClient(device), score: () => 9 },
  { brand: "AULA", supports: (device) => AulaSc590ProHidClient.isSupported(device), create: (device) => new AulaSc590ProHidClient(device), score: () => 9 },
  // The AULA SC380 Pro, LEOBOG GM3 and Royal Kludge M30 share 258a:0136/0138
  // and their report-9 collection; only the model signature tells them apart,
  // so one client reads it and hands off to the right model (sinowealth-520/hid.ts).
  { brand: "SinoWealth", supports: (device) => Sinowealth520HidClient.isSupported(device), create: (device) => new Sinowealth520HidClient(device), score: () => 9 },
  { brand: "Redgear", supports: (device) => RedgearX13HidClient.isSupported(device), create: (device) => new RedgearX13HidClient(device), score: () => 7 },
  { brand: "IPI", supports: (device) => BytechHidClient.isSupported(device), create: (device) => new BytechHidClient(device), score: () => 9 },
  {brand: "ASUS",supports: (device) => AsusHidClient.isSupported(device), create: (device) => new AsusHidClient(device), score: () => 10,},
  { brand: "Dareu", supports: (device) => DareuHidClient.isSupported(device), create: (device) => new DareuHidClient(device), score: () => 9 },
  // Also serves the Redragon M901 Perdition (04d9:fc5e) and M908 Impact
  // (04d9:fc4d) and M808 Storm (04d9:fc5f), Holtek siblings in the same catalog: same collection and
  // transport, with the 0x60 read-answer header.
  { brand: "Redragon", supports: (device) => RedragonHidClient.isSupported(device), create: (device) => new RedragonHidClient(device), score: () => 9 },
  // Same Holtek VID/config collection as Redragon; disjoint by PID 0xfc55.
  { brand: "UtechSmart", supports: (device) => UtechsmartVenusHidClient.isSupported(device), create: (device) => new UtechsmartVenusHidClient(device), score: () => 9 },
  // Shares SinoWealth's 0x258a with the Glorious classic line; disjoint by
  // product id, and the client refuses a settings block that belongs to no
  // bank-framing device it knows (M690 PRO, Cosmic Byte Kilonova 3335IC).
  // The registry label stays the M690 PRO's brand; a Kilonova wearing it
  // briefly before its own status arrives is the GearHub situation below.
  { brand: "Redragon", supports: (device) => RedragonM690ProHidClient.isSupported(device), create: (device) => new RedragonM690ProHidClient(device), score: () => 9 },
  // Shares Compx/Areson's 0x25a7 with AttackSharkHidClient; disjoint by
  // product id (0xfa7e/0xfab0) and usage page (0xff02/0xff01 vs 0xffff).
  { brand: "Redragon", supports: (device) => RedragonM719ProHidClient.isSupported(device), create: (device) => new RedragonM719ProHidClient(device), score: (device) => RedragonM719ProHidClient.supportScore(device) },
  // Shares Holtek's 0x04d9 with Redragon and UtechSmart; disjoint by product id and by usage
  // page (0xff00 here, 0xffa0 there).
  { brand: "Fater", supports: (device) => FaterHidClient.isSupported(device), create: (device) => new FaterHidClient(device), score: () => 7 },
  { brand: "Motospeed", supports: (device) => MotospeedHidClient.isSupported(device), create: (device) => new MotospeedHidClient(device), score: () => 7 },
  { brand: "Zaunkoenig", supports: (device) => ZaunkoenigHidClient.isSupported(device), create: (device) => new ZaunkoenigHidClient(device), score: () => 10 },
  { brand: "Corsair", supports: (device) => CorsairHidClient.isSupported(device), create: (device) => new CorsairHidClient(device), score: () => 8 },
  { brand: "Corsair", supports: (device) => CorsairBragiHidClient.isSupported(device), create: (device) => new CorsairBragiHidClient(device), score: () => 8 },
  { brand: "Finalmouse", supports: (device) => FinalmouseHidClient.isSupported(device), create: (device) => new FinalmouseHidClient(device), score: () => 10 },
  // Scored above EggWeHidClient.supportScore's ~50 ceiling: a 4K v2 dongle
  // (PID 0x1970) exposes WE-shaped sibling interfaces next to this one.
  { brand: "Endgame Gear", supports: (device) => EggOp1HidClient.isSupported(device), create: (device) => new EggOp1HidClient(device), score: () => 100 },
  // OT PIDs (0x1903/0x1905/0x1906) are disjoint from every K26/WE catalog by
  // product id, so this never contends with the drivers above.
  { brand: "Endgame Gear", supports: (device) => EggOtHidClient.isSupported(device), create: (device) => new EggOtHidClient(device), score: () => 100 },
  { brand: "Endgame Gear", supports: eggWeIsSupported, create: eggWeCreate, score: eggWeSupportScore },
  { brand: "Pulsar", supports: (device) => PulsarXs1HidClient.isSupported(device), create: (device) => new PulsarXs1HidClient(device), score: () => 8 },
  { brand: "Pulsar", supports: (device) => PulsarProHidClient.isSupported(device), create: (device) => new PulsarProHidClient(device), score: () => 8 },
  { brand: "Pulsar", supports: (device) => PulsarAresonHidClient.isSupported(device), create: (device) => new PulsarAresonHidClient(device), score: () => 8 },
  { brand: "GravaStar", supports: (device) => GravaStarHidClient.isSupported(device), create: (device) => new GravaStarHidClient(device), score: () => 7 },
  { brand: "Fantech", supports: (device) => FantechCompxHidClient.isSupported(device), create: (device) => new FantechCompxHidClient(device), score: () => 7 },
  { brand: "Pulsar", supports: (device) => PulsarHidClient.isSupported(device), create: (device) => new PulsarHidClient(device), score: () => 7 },
  { brand: "Teevolution", supports: (device) => TeevolutionHidClient.isSupported(device), create: (device) => new TeevolutionHidClient(device), score: () => 7 },
  { brand: "VGN", supports: (device) => VgnF2HidClient.isSupported(device), create: (device) => new VgnF2HidClient(device), score: () => 7 },
  { brand: "VAXEE", supports: (device) => VaxeeHidClient.isSupported(device), create: (device) => new VaxeeHidClient(device), score: () => 7 },
  // XCTECH 0x248a (Kmart 43499755 / Delux M800 Pro / INPHIC IN9 / Ninjutso Sora V1): PIDs 0x5b2e/0x5b2f with the 0xff00 report-0x0c collection.
  { brand: "Kmart", supports: (device) => KmartHidClient.isSupported(device), create: (device) => new KmartHidClient(device), score: () => 7 },
  // 8BitDo Retro R8 receiver (2dc8:5206), its 0xFF00/0x01 vendor collection; read-only.
  { brand: "8BitDo", supports: (device) => EightBitDoHidClient.isSupported(device), create: (device) => new EightBitDoHidClient(device), score: () => 7 },
  { brand: "Logitech", supports: (device) => LogitechHidppClient.isSupported(device), create: (device) => new LogitechHidppClient(device), score: (device) => LogitechHidppClient.supportScore(device) },
  { brand: "WLMouse", supports: (device) => WLMouseBeastX4kHidClient.isSupported(device), create: (device) => new WLMouseBeastX4kHidClient(device), score: () => 6 },
  { brand: "WLMouse", supports: (device) => WLMouseHidClient.isSupported(device), create: (device) => new WLMouseHidClient(device), score: () => 5 },
  { brand: "Lamzu", supports: (device) => LamzuHidClient.isSupported(device), create: (device) => new LamzuHidClient(device), score: () => 5 },
  { brand: "Noir Gear", supports: (device) => NoirM1NexHidClient.isSupported(device), create: (device) => new NoirM1NexHidClient(device), score: () => 8 },
  { brand: "Lamzu", supports: (device) => LamzuAtlantisHidClient.isSupported(device), create: (device) => new LamzuAtlantisHidClient(device), score: () => 5 },
  { brand: "Attack Shark", supports: (device) => AttackSharkCompxHidClient.isSupported(device) || AttackSharkHidClient.isSupported(device), create: (device) => AttackSharkCompxHidClient.isSupported(device) ? new AttackSharkCompxHidClient(device) : new AttackSharkHidClient(device), score: (device) => AttackSharkCompxHidClient.isSupported(device) ? 7 : 5 },
  // EWEADN's CompX generation (Z7) sits on Scyrox's shared ids
  // (0x3554:0xf515 wired / 0xf517 receiver) under its own USB name, and the
  // receiver's generic "EWEADN 8K" string says nothing about the paired mouse,
  // so identify() confirms it through CompX's 0x01 handshake (CID 0x29).
  // Ahead of Scyrox, which claims the ids by product id alone.
  { brand: "EWEADN", supports: (device) => EweadnCompxHidClient.isSupported(device), create: (device) => new EweadnCompxHidClient(device), score: () => 7 },
  // Scyrox rides the Atlantis client on CompX's shared vendor id; its ids are
  // disjoint from Lamzu's own table and excluded from Pulsar's catch-all
  // 0x3554 claim.
  { brand: "Scyrox", supports: (device) => ScyroxHidClient.isSupported(device), create: (device) => new ScyroxHidClient(device), score: () => 6 },
  // Zaopin likewise: its ids are Zaopin-only and excluded from Pulsar's claim.
  { brand: "Zaopin", supports: (device) => ZaopinHidClient.isSupported(device), create: (device) => new ZaopinHidClient(device), score: () => 6 },
  { brand: "Hator", supports: (device) => HatorHidClient.isSupported(device), create: (device) => new HatorHidClient(device), score: () => 6 },
  // Redragon M933-ULT (CompX 0x3554:0xfb35 / 0xfb36): disjoint and excluded from Pulsar's claim.
  { brand: "Redragon", supports: (device) => RedragonCompxHidClient.isSupported(device), create: (device) => new RedragonCompxHidClient(device), score: () => 6 },
  { brand: "moddoMOUSE", supports: (device) => ModdoHidClient.isSupported(device), create: (device) => new ModdoHidClient(device), score: () => 5 },
  { brand: "Ninjutso", supports: (device) => NinjutsoHidClient.isSupported(device), create: (device) => new NinjutsoHidClient(device), score: () => 7 },
  { brand: "Orbital", supports: (device) => OrbitalHidClient.isSupported(device), create: (device) => new OrbitalHidClient(device), score: () => 6 },
  { brand: "Darmoshark", supports: (device) => DarmosharkHidClient.isSupported(device), create: (device) => new DarmosharkHidClient(device), score: () => 7 },
  { brand: "RAWM", supports: (device) => RawmHidClient.isSupported(device), create: (device) => new RawmHidClient(device), score: () => 7 },
  // The Naga V2 HyperSpeed is one of the shared client's products, with its
  // buttons on top, so it is handed its own client here rather than claimed by
  // a second entry the overlap check would reject.
  { brand: "Razer", supports: (device) => RazerHidClient.isSupported(device), create: (device) => RazerNagaHidClient.isSupported(device) ? new RazerNagaHidClient(device) : new RazerHidClient(device), score: () => 6 },
  { brand: "Razer", supports: (device) => RazerCobraHidClient.isSupported(device), create: (device) => new RazerCobraHidClient(device), score: () => 6 },
  { brand: "Razer", supports: (device) => RazerViperMiniHidClient.isSupported(device), create: (device) => new RazerViperMiniHidClient(device), score: () => 6 },
  { brand: "Razer", supports: (device) => RazerViperHidClient.isSupported(device), create: (device) => new RazerViperHidClient(device), score: () => 6 },
  { brand: "ATK", supports: (device) => AtkBitmouseHidClient.isSupported(device), create: (device) => new AtkBitmouseHidClient(device), score: () => 7 },
  { brand: "ATK", supports: (device) => AtkHidClient.isSupported(device), create: (device) => new AtkHidClient(device), score: () => 5 },
  { brand: "Delux", supports: (device) => DeluxHidClient.isSupported(device), create: (device) => new DeluxHidClient(device), score: () => 6 },
  { brand: "VortexSeries", supports: (device) => VortexSeriesHidClient.isSupported(device), create: (device) => new VortexSeriesHidClient(device), score: () => 6 },
  { brand: "Razer", supports: (device) => RazerViperV4ProHidClient.isSupported(device), create: (device) => new RazerViperV4ProHidClient(device), score: () => 7 },
  // Launcher's order: the 0xffc1 collection, then 0x8c, then the 4K family's 0xff0a.
  { brand: "Keychron", supports: (device) => Keychron8kHidClient.isSupported(device), create: (device) => new Keychron8kHidClient(device), score: () => 7 },
  { brand: "Keychron", supports: (device) => Keychron1kHidClient.isSupported(device), create: (device) => new Keychron1kHidClient(device), score: () => 7 },
  { brand: "Keychron", supports: (device) => Keychron4kHidClient.isSupported(device), create: (device) => new Keychron4kHidClient(device), score: () => 7 },
  { brand: "Keychron", supports: (device) => Keychron8kNordicHidClient.isSupported(device), create: (device) => new Keychron8kNordicHidClient(device), score: () => 7 },
  { brand: "Keychron", supports: (device) => KeychronNapeHidClient.isSupported(device), create: (device) => new KeychronNapeHidClient(device), score: () => 6 },
  // Ahead of Fantech: GearHub-V5 mice (Lingbao M5 Pro, Attack Shark R2, …)
  // answer on the same VID 0x3151, usage page 0xFFFF, usage 0x02 interface
  // that FantechHidClient claims, but need the 2.4G relay handshake and the
  // Bit7 checksum that driver has no notion of. Scoped to the two receiver
  // product ids so it cannot shadow Fantech's own hardware. The client
  // identifies the specific model from the device id after connecting; the
  // registry label is the M5 Pro's brand (the fallback identity).
  // Angry Miao reuses Yichip product ids (cable, receiver and the AJ179 PRO's
  // Bluetooth id); its own driver claims them by name, so these two step aside.
  { brand: "Lingbao", supports: (device) => GearHubHidClient.isSupported(device) && !AngryMiaoAm30HidClient.isSupported(device), create: (device) => new GearHubHidClient(device), score: () => 7 },
  // RY6601 / CH585 (0x5043 USB, 0x5045 2.4 GHz) individual-command mice on the
  // same shared VID 0x3151; resolves the verified model (Xinmeng M3) from 0x8F.
  { brand: "XINMENG", supports: (device) => GearHubRy6601HidClient.isSupported(device), create: (device) => new GearHubRy6601HidClient(device), score: () => 7 },
  { brand: "Angry Miao", supports: (device) => AngryMiaoAm30HidClient.isSupported(device), create: (device) => new AngryMiaoAm30HidClient(device), score: () => 7 },
  { brand: "Angry Miao", supports: (device) => AngryMiaoAm35HidClient.isSupported(device), create: (device) => new AngryMiaoAm35HidClient(device), score: () => 7 },
  { brand: "Angry Miao", supports: (device) => AngryMiaoAm30R2HidClient.isSupported(device), create: (device) => new AngryMiaoAm30R2HidClient(device), score: () => 7 },
  { brand: "Fantech", supports: (device) => FantechHidClient.isSupported(device) && !AngryMiaoAm30HidClient.isSupported(device), create: (device) => new FantechHidClient(device), score: () => 5 },
  { brand: "Wooting", supports: (device) => WootingHidClient.isSupported(device), create: (device) => new WootingHidClient(device), score: () => 6 },
  { brand: "WALLHACK", supports: (device) => WallhackMouseHidClient.isSupported(device), create: (device) => new WallhackMouseHidClient(device), score: () => 8 },
  { brand: "WALLHACK", supports: (device) => WallhackKeyboardHidClient.isSupported(device), create: (device) => new WallhackKeyboardHidClient(device), score: () => 8 },
  { brand: "G-Wolves", supports: (device) => GWolvesHidClient.isSupported(device), create: (device) => new GWolvesHidClient(device), score: () => 7 },
  { brand: "G-Wolves", supports: (device) => GWolvesXviHidClient.isSupported(device), create: (device) => new GWolvesXviHidClient(device), score: () => 7 },
  { brand: "G-Wolves", supports: (device) => GWolvesXviNewHidClient.isSupported(device), create: (device) => new GWolvesXviNewHidClient(device), score: () => 7 },
  { brand: "SteelSeries", supports: (device) => SteelSeriesRival3HidClient.isSupported(device), create: (device) => new SteelSeriesRival3HidClient(device), score: () => 6 },
  { brand: "SteelSeries", supports: (device) => SteelSeriesRival100HidClient.isSupported(device), create: (device) => new SteelSeriesRival100HidClient(device), score: () => 6 },
  { brand: "SteelSeries", supports: (device) => SteelSeriesRival110HidClient.isSupported(device), create: (device) => new SteelSeriesRival110HidClient(device), score: () => 6 },
  { brand: "SteelSeries", supports: (device) => SteelSeriesRival300HidClient.isSupported(device), create: (device) => new SteelSeriesRival300HidClient(device), score: () => 6 },
  { brand: "SteelSeries", supports: (device) => SteelSeriesAerox3HidClient.isSupported(device), create: (device) => new SteelSeriesAerox3HidClient(device), score: () => 6 },
  { brand: "SteelSeries", supports: (device) => SteelSeriesAerox3WirelessHidClient.isSupported(device), create: (device) => new SteelSeriesAerox3WirelessHidClient(device), score: () => 6 },
  { brand: "SteelSeries", supports: (device) => SteelSeriesRival3WirelessHidClient.isSupported(device), create: (device) => new SteelSeriesRival3WirelessHidClient(device), score: () => 6 },
  { brand: "SteelSeries", supports: (device) => SteelSeriesAerox5HidClient.isSupported(device), create: (device) => new SteelSeriesAerox5HidClient(device), score: () => 6 },
  { brand: "SteelSeries", supports: (device) => SteelSeriesAerox5WirelessHidClient.isSupported(device), create: (device) => new SteelSeriesAerox5WirelessHidClient(device), score: () => 6 },
  { brand: "SteelSeries", supports: (device) => SteelSeriesRival650HidClient.isSupported(device), create: (device) => new SteelSeriesRival650HidClient(device), score: () => 6 },
  { brand: "SteelSeries", supports: (device) => SteelSeriesRival600HidClient.isSupported(device), create: (device) => new SteelSeriesRival600HidClient(device), score: () => 6 },
  { brand: "SteelSeries", supports: (device) => SteelSeriesAerox9WirelessHidClient.isSupported(device), create: (device) => new SteelSeriesAerox9WirelessHidClient(device), score: () => 6 },
  { brand: "SteelSeries", supports: (device) => SteelSeriesRival310HidClient.isSupported(device), create: (device) => new SteelSeriesRival310HidClient(device), score: () => 6 },
  { brand: "SteelSeries", supports: (device) => SteelSeriesPrimePlusHidClient.isSupported(device), create: (device) => new SteelSeriesPrimePlusHidClient(device), score: () => 6 },
  { brand: "SteelSeries", supports: (device) => SteelSeriesPrimeMiniWirelessHidClient.isSupported(device), create: (device) => new SteelSeriesPrimeMiniWirelessHidClient(device), score: () => 6 },
  { brand: "SteelSeries", supports: (device) => SteelSeriesPrimeMiniHidClient.isSupported(device), create: (device) => new SteelSeriesPrimeMiniHidClient(device), score: () => 6 },
  { brand: "SteelSeries", supports: (device) => SteelSeriesSenseiTenHidClient.isSupported(device), create: (device) => new SteelSeriesSenseiTenHidClient(device), score: () => 6 },
  { brand: "SteelSeries", supports: (device) => SteelSeriesSenseiRivalProHidClient.isSupported(device), create: (device) => new SteelSeriesSenseiRivalProHidClient(device), score: () => 6 },
  { brand: "SteelSeries", supports: (device) => SteelSeriesSensei310HidClient.isSupported(device), create: (device) => new SteelSeriesSensei310HidClient(device), score: () => 6 },
  { brand: "SteelSeries", supports: (device) => SteelSeriesRival5HidClient.isSupported(device), create: (device) => new SteelSeriesRival5HidClient(device), score: () => 6 },
  { brand: "SteelSeries", supports: (device) => SteelSeriesRival3Gen2HidClient.isSupported(device), create: (device) => new SteelSeriesRival3Gen2HidClient(device), score: () => 6 },
  { brand: "SteelSeries", supports: (device) => SteelSeriesRival3WirelessV2HidClient.isSupported(device), create: (device) => new SteelSeriesRival3WirelessV2HidClient(device), score: () => 6 },
  { brand: "SteelSeries", supports: (device) => SteelSeriesAerox3WirelessGen2HidClient.isSupported(device), create: (device) => new SteelSeriesAerox3WirelessGen2HidClient(device), score: () => 6 },
  { brand: "SteelSeries", supports: (device) => SteelSeriesSenseiRawHidClient.isSupported(device), create: (device) => new SteelSeriesSenseiRawHidClient(device), score: () => 6 },
  { brand: "Glorious", supports: (device) => GloriousHidClient.isSupported(device), create: (device) => new GloriousHidClient(device), score: () => 5 },
  { brand: "Glorious", supports: (device) => GloriousClassicHidClient.isSupported(device), create: (device) => new GloriousClassicHidClient(device), score: () => 5 },
  // Same vendor id as the classic family; disjoint by product id.
  { brand: "Glorious", supports: (device) => GloriousCore2HidClient.isSupported(device), create: (device) => new GloriousCore2HidClient(device), score: () => 5 },
  // Original wired Model O / D (SinoWealth 258a:0036 / 0033) and Model O
  // Eternal (3794:a000); disjoint from the classic family by product id.
  { brand: "Glorious", supports: (device) => GloriousSinowealthHidClient.isSupported(device), create: (device) => new GloriousSinowealthHidClient(device), score: () => 5 },
  // Original wired Model I (22d4:1503): its own A1/A0 report protocol, not the
  // classic one; the classic product table no longer lists it.
  { brand: "Glorious", supports: (device) => GloriousModelIHidClient.isSupported(device), create: (device) => new GloriousModelIHidClient(device), score: () => 5 },
  { brand: "MCHOSE", supports: (device) => MchoseA5ProMaxHidClient.isSupported(device), create: (device) => new MchoseA5ProMaxHidClient(device), score: () => 8 },
  { brand: "MCHOSE", supports: (device) => MchoseHidClient.isSupported(device), create: (device) => new MchoseHidClient(device), score: () => 7 },
  { brand: "MCHOSE", supports: (device) => MchoseDockHidClient.isSupported(device), create: (device) => new MchoseDockHidClient(device), score: () => 7 },
  // The A7 V3 generation shares the V2 usage page but not its protocol; the
  // two matchers are kept disjoint by product id.
  { brand: "MCHOSE", supports: (device) => MchoseV3HidClient.isSupported(device), create: (device) => new MchoseV3HidClient(device), score: () => 7 },
  { brand: "K-snake", supports: (device) => KsnakeHidClient.isSupported(device), create: (device) => new KsnakeHidClient(device), score: () => 5 },
  // Shares VIDs 0xA8A4/0xA8A5 and the 0xFF01:0x10 collection with K-snake; the
  // two stay disjoint by product id (K-snake owns 0x2255).
  { brand: "AJAZZ", supports: (device) => AjazzHidClient.isSupported(device), create: (device) => new AjazzHidClient(device), score: () => 7 },
  { brand: "AJAZZ", supports: (device) => AjazzAj200pHidClient.isSupported(device), create: (device) => new AjazzAj200pHidClient(device), score: () => 7 },
  // The AJ139 V2 MC over Bluetooth reports Xiaomi's vendor id; matched by product id and name.
  { brand: "AJAZZ", supports: (device) => AjazzAj139BluetoothHidClient.isSupported(device), create: (device) => new AjazzAj139BluetoothHidClient(device), score: () => 7 },
  { brand: "Microsoft", supports: (device) => MicrosoftHidClient.isSupported(device), create: (device) => new MicrosoftHidClient(device), score: () => 5 },
  // Shares vendor id 0x093a with Glorious (see vendors.ts), but claims only
  // its own two product ids, so the two drivers never contend for a device.
  { brand: "Incott", supports: (device) => IncottHidClient.isSupported(device), create: (device) => new IncottHidClient(device), score: () => 8 },
  { brand: "HyperX", supports: (device) => HyperXHidClient.isSupported(device), create: (device) => new HyperXHidClient(device), score: () => 5 },
  // HyperX NGENUITY 3.x ("universal") protocol (e.g. Pulsefire Haste 2 S,
  // 03F0:0BB8 on usage page 0xFF90 / usage 0xFF00 with numbered 63-byte reports).
  // Disjoint from legacy HyperXHidClient (usage page 0xFF00 / usage 0x01).
  { brand: "HyperX", supports: (device) => HyperXUniversalHidClient.isSupported(device), create: (device) => new HyperXUniversalHidClient(device), score: () => 7 },
  { brand: "Ryunix", supports: (device) => KyuProMx1Client.isSupported(device), create: (device) => new KyuProMx1Client(device), score: () => 7 },
  // Shares VID 0x04F3 and both Ryunix product IDs; disjoint by the configuration
  // collection's usage (0x00 here, 0xC7 for the Kyu Pro MX1).
  { brand: "Amkette", supports: (device) => AmketteXsHidClient.isSupported(device), create: (device) => new AmketteXsHidClient(device), score: () => 7 },
  // First-generation XS Flow receiver: own vendor id 0x32C2, which no other driver claims; listen-only.
  { brand: "Amkette", supports: (device) => AmketteXsFlowHidClient.isSupported(device), create: (device) => new AmketteXsFlowHidClient(device), score: () => 7 },
  // Rapoo's VT9 Pro and VT2 use separate configuration collections. The MT760
  // shares the VT9 Pro's; disjoint by product id.
  { brand: "Rapoo", supports: (device) => RapooVt2HidClient.isSupported(device), create: (device) => new RapooVt2HidClient(device), score: () => 7 },
  { brand: "Rapoo", supports: (device) => RapooHidClient.isSupported(device), create: (device) => new RapooHidClient(device), score: () => 7 },
  { brand: "Rapoo", supports: (device) => RapooMt760HidClient.isSupported(device), create: (device) => new RapooMt760HidClient(device), score: () => 7 },
  { brand: "Cooler Master", supports: (device) => CoolerMasterHidClient.isSupported(device), create: (device) => new CoolerMasterHidClient(device), score: () => 7 },
  // Shares the vendor id with the line above; disjoint by product id and usage page.
  { brand: "Cooler Master", supports: (device) => CoolerMasterMm712HidClient.isSupported(device), create: (device) => new CoolerMasterMm712HidClient(device), score: () => 7 },
  { brand: "AJAZZ", supports: (device) => AjazzAk820HidClient.isSupported(device), create: (device) => new AjazzAk820HidClient(device), score: () => 7 },
  // Hitscan owns vendor id 0x3770, which no other driver claims. Two protocol
  // generations coexist: the current web/control.hitscan.com channel is a
  // 64-byte feature report 0, while the native Utility uses report 8. The
  // shapes are disjoint, so each interface reaches its own client.
  { brand: "Hitscan", supports: (device) => HitscanXviHidClient.isSupported(device), create: (device) => new HitscanXviHidClient(device), score: () => 10 },
  { brand: "Hitscan", supports: (device) => HitscanHidClient.isSupported(device), create: (device) => new HitscanHidClient(device), score: () => 7 },
  // ROCCAT shares no vendor id entry with any driver above. The Kone Pro Air's
  // output channel (0xFF00:1 on the dongle, 0xFF13:1 over the cable) is
  // claimed by product id.
  { brand: "ROCCAT", supports: (device) => RoccatHidClient.isSupported(device), create: (device) => new RoccatHidClient(device), score: () => 6 },
  // The Kone XP (0x2c8b) speaks numbered feature reports on its 0xFF01:1
  // interface instead; it is claimed by product id plus reports 4, 5, 6 and 7,
  // so neither ROCCAT client can match the other's interface.
  { brand: "ROCCAT", supports: (device) => RoccatKoneXpHidClient.isSupported(device), create: (device) => new RoccatKoneXpHidClient(device), score: () => 6 },
  // Thermaltake owns vendor id 0x264a, which no other driver claims. Chrome on
  // Windows hides the config collection; the mouse interface still switches
  // profiles, and the keyboard interface alone is status only.
  { brand: "Thermaltake", supports: (device) => ThermaltakeHidClient.isSupported(device), create: (device) => new ThermaltakeHidClient(device), score: (device) => THERMALTAKE_CHANNEL_SCORE[thermaltakeChannel(device) ?? "none"] },
  // Instant A825 controls: VID 0x30FA with a report-7 feature collection on
  // usage page 0xFF01. Sades sells several A825 mice under one driver.
  { brand: "Sades", supports: (device) => InstantA825HidClient.isSupported(device), create: (device) => new InstantA825HidClient(device), score: () => 7 },
  // Xiaomi owns vendor id 0x2717, shared only with the AJAZZ AJ139 V2 MC
  // on Bluetooth (its own product id). No HID
  // descriptor has been captured, so the driver selects its collection by
  // shape (any collection with both input and output reports).
  { brand: "Xiaomi", supports: (device) => XiaomiHidClient.isSupported(device), create: (device) => new XiaomiHidClient(device), score: () => 7 },
  // Pins product ID and vendor collection, so Huawei phones and modems never match.
  { brand: "HUAWEI", supports: (device) => HuaweiHidClient.isSupported(device), create: (device) => new HuaweiHidClient(device), score: () => 7 },
  // A4Tech Bloody: pid 09da with a report-7 feature collection on the ff32
  // page. Only the R36 Ultra configuration family (0x0438) answers with the
  // encodings this client sends, so readStatus() verifies the family byte and
  // refuses anything else instead of writing a guessed frame.
  { brand: "HECATE", supports: (device) => HecateG3mProHidClient.isSupported(device), create: (device) => new HecateG3mProHidClient(device), score: () => 7 },
  { brand: "A4Tech", supports: (device) => A4techHidClient.isSupported(device), create: (device) => new A4techHidClient(device), score: () => 6 },
  { brand: "Bloody", supports: (device) => BloodyHidClient.isSupported(device), create: (device) => new BloodyHidClient(device), score: () => 8 },
];

const THERMALTAKE_CHANNEL_SCORE = { config: 7, short: 5, none: 2 } as const;

function driverFor(device: HIDDevice): DeviceDriver | undefined {
  return DEVICE_DRIVERS.find((driver) => driver.supports(device));
}

export function createSupportedClient(device: HIDDevice): SupportedClient | null {
  return driverFor(device)?.create(device) ?? null;
}

export function clientSupportScore(device: HIDDevice): number {
  return driverFor(device)?.score(device) ?? 0;
}

export function deviceBrand(client: SupportedClient): string {
  if (client instanceof BloodyHidClient) return "Bloody";
  if (client instanceof EggOp1HidClient || client instanceof EggOtHidClient || isEggWeClient(client)) return "Endgame Gear";
  if (client instanceof LamzuHidClient) return client.deviceBrand();
  if (client instanceof AtkHidClient) return client.deviceBrand();
  if (client instanceof AtkBitmouseHidClient) return client.deviceBrand();
  if (client instanceof DeluxHidClient) return client.deviceBrand();
  if (client instanceof VortexSeriesHidClient) return client.deviceBrand();
  if (client instanceof KmartHidClient) return client.deviceBrand();
  if (client instanceof AttackSharkHidClient) return client.deviceBrand();
  if (client instanceof AmketteXsHidClient) return client.deviceBrand();
  if (client instanceof Sinowealth520HidClient) return client.deviceBrand();
  if (client instanceof RedragonM719ProHidClient) return client.deviceBrand();
  if (client instanceof KsnakeHidClient && isNoirM2NexDevice(client.device)) return "Noir Gear";
  if (client instanceof KsnakeHidClient && isAjazzAj139V2McDevice(client.device)) return "AJAZZ";
  return driverFor(client.device)?.brand ?? "Unknown";
}
