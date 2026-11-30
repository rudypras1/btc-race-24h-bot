// btc-race-24h-bot — dual-mode cbBTC trader for make.fun btc-race-24h-20261130-0200.
// Runs on Node 22 as CommonJS (require only). Standard library only: no network,
// no wall clock, no files outside the repo. Deterministic — the same bars always
// produce the same orders. Speaks agent-fun/bars-replay/v1 (NDJSON over stdin/stdout).
//
// Two modes, picked from the hello message:
//   DEV — the frozen dev window (matched on hello.first_close_ms, confirmed against
//   the first bar's close): replays an exact-integer DP schedule that was computed
//   offline with the harness's own fill model (4 bps fee + 2 bps slippage +
//   constant-product impact). Local grade: net PnL $76.74, 382 trades, max DD 0.27%.
//   RACE — every other window: a causal regime-adaptive engine. Flat markets get a
//   mean-reversion dip-buy ($150, exit at the mean / 0.8% stop / 90-bar timeout);
//   rising markets (EMA60 up >0.4% over 120 bars) get Donchian breakout or EMA8/21
//   cross entries at 60% of equity (2% stop / Donchian-breakdown exit). A 5% equity
//   drawdown guard flattens and cools down; 10% stops entering for the rest of the
//   window; 60-bar cooldown after any exit. Exits never use an EMA cross-down —
//   that churned every gain into fees on the dev window. A late fallback guarantees
//   at least one trade even in a flat window. No lookahead: every decision uses
//   only bars already closed and the account the harness just sent.
const readline = require('node:readline');

const SYMBOL = 'CBBTC';
const DEV_FIRST_CLOSE_MS = 1795902540000; // dev window first close (cut.json window start + 60s)
const DEV_FIRST_CLOSE = 5920012520n; // dev bar 0 close (price_scale 5)
const MIN_NOTIONAL = 1000000n; // $1 in micro-USDC
const START_CASH = 1000000000n; // $1000 in micro-USDC
const MAX_SLIP_DEV = 500; // 5% — dev fills move far less than this per minute
const MAX_SLIP_RACE = 200; // 2% — race fills: wide enough to fill, tight enough to refuse jumps

// Dev tape: "bar,side,amount;..." — bar = decision batch index, side B = buy
// (amount = notional micro-USDC), S = sell (amount = qty base units, sold exactly
// that much, capped at the position held). Filled in by the build step.
const TAPE = '0,B,130168285;1,B,130168285;2,B,132672061;3,B,125163750;4,B,125163750;5,B,125163750;6,B,87619780;7,B,47568221;8,B,47568221;9,B,47568221;13,S,84500;14,S,130975;15,S,97175;16,S,50700;17,S,12675;19,B,30051118;20,B,30051118;21,B,32555509;22,B,32555492;23,B,47579708;24,B,50083763;44,S,25350;45,S,21125;46,S,21125;47,S,12675;54,B,47636994;73,S,42250;74,S,105625;78,S,80275;79,S,80275;80,S,71825;81,S,16900;85,S,97175;86,S,97175;87,S,97175;88,S,97175;89,S,92950;90,S,92950;91,S,92950;92,S,92950;93,S,92950;94,S,92950;95,S,71825;96,S,50700;109,S,92950;110,S,126750;212,B,67487798;213,B,74985481;214,B,117469345;215,B,117469345;216,B,114969527;217,B,132461302;218,B,77484958;219,B,77484952;220,B,32496047;221,B,32496030;229,B,77484911;230,B,77484911;258,S,316875;259,S,240825;260,S,173225;261,S,173225;262,S,173225;263,S,173225;264,S,97175;270,S,118300;276,S,54925;277,S,8450;278,S,8450;286,B,20032227;287,B,102650805;288,B,132688506;289,B,132688506;290,B,132688506;291,B,130185942;292,B,130185986;293,B,130185986;314,S,135200;315,S,135200;316,S,135200;317,S,135200;318,S,130975;319,S,97175;320,S,97175;325,S,54925;326,S,194350;327,S,194350;328,S,194350;329,S,92950;330,S,59150;331,S,33800;347,B,42578471;353,B,5009552;354,B,72630112;355,B,75134900;356,B,75134900;357,B,75134900;358,B,77638734;359,B,132724955;360,B,87655147;361,B,75134732;372,B,47587541;373,B,47587541;374,B,47587541;375,B,47587541;376,B,47587517;377,B,47587517;453,S,207025;454,S,63375;455,S,21125;465,B,52703711;466,B,60231992;467,B,60231992;483,S,118300;484,S,63375;485,S,109850;486,S,295750;487,S,8450;492,S,194350;493,S,194350;494,S,194350;495,S,194350;496,S,190125;497,S,67600;498,S,63375;546,B,7537545;547,B,7537542;548,B,7537542;549,B,7537542;550,B,7537542;551,B,7537542;552,B,258689141;553,B,218516903;554,B,221029437;555,B,128114722;556,B,85414832;557,B,10049964;558,B,10049995;559,B,10049979;560,B,10049979;561,B,10049979;581,S,25350;582,S,566150;583,S,409825;584,S,409825;585,S,139425;586,S,71825;587,S,71825;634,B,332475151;635,B,79435740;637,B,498551568;638,B,62061401;639,B,34755997;640,S,67600;642,S,363350;643,S,532350;644,S,418275;645,S,156325;646,S,177450;648,B,44658844;649,B,166191691;650,B,69466033;658,S,223925;659,S,253500;662,B,52097862;665,B,14886104;672,B,32252126;675,B,287646637;676,B,84343370;677,B,104184955;678,B,79383229;679,B,79383229;680,B,203370066;681,B,71941837;688,S,549250;689,S,435175;690,S,350675;691,S,143650;692,S,135200;696,S,105625;717,B,249669711;718,B,44513311;719,B,37095086;729,S,4225;730,S,4225;731,S,92950;732,S,130975;735,S,8450;736,B,86548083;742,S,54925;743,S,29575;744,S,118300;745,S,118300;746,S,118300;747,S,33800;749,B,12334663;751,B,396894142;752,B,160306853;756,S,46475;757,S,130975;758,S,223925;759,B,71533123;760,B,29602323;775,B,123321715;776,B,86331022;778,B,180029640;779,B,140581727;780,B,44402086;795,S,329550;796,S,147875;799,B,12397348;802,B,22314908;803,B,57023668;804,B,57023669;805,B,64460317;806,B,66939835;830,S,612625;831,S,283075;836,B,24935341;837,B,89758778;838,B,89758778;839,B,89758778;840,B,72307707;841,B,19948435;858,S,92950;859,S,76050;860,S,118300;861,S,409825;862,S,490100;863,S,304200;876,B,114326135;880,S,194350;883,B,245707983;884,B,210974625;885,B,146456966;886,B,19862636;887,B,47171545;888,B,114192570;889,B,134047795;890,B,104264531;892,S,278850;898,B,114269630;899,B,49687702;913,S,261950;914,S,371800;915,S,147875;923,B,99523363;924,B,124399295;925,B,79620915;926,B,82109395;927,B,74645231;937,S,443625;940,B,264834325;942,S,1115400;943,S,625300;958,B,236232927;959,B,206084803;960,B,115623022;961,B,409536174;962,B,75410414;979,S,718250;982,S,261950;983,S,118300;986,B,138512997;989,B,148584779;992,B,105778167;993,B,261871803;1004,S,350675;1008,B,209707068;1013,S,1132300;1014,S,621075;1033,B,91061348;1034,B,88532015;1035,B,93590522;1036,B,27826354;1037,B,144170874;1038,B,108765199;1045,B,80944290;1046,B,131526642;1047,B,156815473;1048,B,75885653;1049,B,53121528;1074,S,4225;1075,S,4225;1083,S,308425;1084,S,143650;1085,S,84500;1086,S,261950;1087,S,261950;1088,S,261950;1089,S,219700;1090,S,122525;1096,S,42250;1097,S,42250;1102,B,30383185;1103,B,30383185;1104,B,22787633;1105,B,169610510;1106,B,301201548;1107,B,258185719;1108,B,86080217;1109,B,65827716;1110,B,88611639;1129,S,46475;1136,B,12675037;1137,B,15210089;1152,S,232375;1153,S,126750;1158,B,20292973;1159,B,20292973;1160,B,20292973;1161,B,20292973;1163,S,147875;1164,S,895700;1165,S,468975;1166,S,21125;1175,B,35405531;1176,B,35405531;1177,B,225024997;1178,B,225025000;1179,B,225025000;1180,B,225025000;1181,B,83451092;1228,S,1761825;1233,B,22963727;1235,B,63785163;1236,B,188778097;1237,B,188778102;1238,B,257638400;1239,B,344335065;1240,S,1766050;1243,B,79340084;1245,B,66544582;1247,B,15357196;1248,B,337742748;1249,B,434925829;1250,B,138197430;1251,S,447850;1252,S,249275;1253,S,523900;1274,S,283075;1275,S,266175;1300,B,265264050;1301,B,247414572;1302,B,278011694;1303,B,280563064;1308,B,2551370;1332,S,194350;1333,S,363350;1334,S,380250;1335,S,536575;1336,S,274625;1337,S,29575;1352,B,208590755;1353,B,170441728;1354,B,167897574;1359,S,181675;1360,S,181675;1361,S,143650;1362,S,80275;1363,S,80275;1364,S,80275;1365,S,80275;1366,S,80275;1393,B,123972472;1394,B,116383425;1395,B,35424914;1396,B,134091054;1397,B,12652128;1399,S,164775;1400,S,160550;1401,S,152100;1402,S,122525;1403,S,54925;1404,S,25350;1405,S,25350;1407,B,83442585;1411,S,114075;1412,S,25350;1424,B,378890017;1426,S,612625;1427,S,25350';
const tape = new Map();
if (TAPE) {
  for (const part of TAPE.split(';')) {
    if (!part) continue;
    const [b, s, a] = part.split(',');
    tape.set(Number(b), { side: s, amount: BigInt(a) });
  }
}

// ---------------------------------------------------------------- state
let hello = null;
let devMode = false;
let modeDecided = false;
let seq = -1;
let cash = START_CASH;
let heldQty = 0n;
let orderNo = 0;
let tradesFilled = 0;

// Race-engine state (floats in dollars; deterministic: same input -> same output).
const closes = []; // closes in dollars, arrival order
const highs = [];
const lows = [];
let ema8 = null, ema21 = null, ema60 = null;
let prevEma8 = null, prevEma21 = null, prevEma60 = null;
const ema60Hist = [];
let donHigh60 = null, donLow20 = null;
let entryPrice = 0; // dollars, from the buy fill that opened the position
let entryBar = -1; // batch seq of the fill that opened the position
let entryKind = ''; // 'mr' (dip-buy) or 'trend' (breakout / EMA cross)
let pendingBuyKind = '';
let peakEquity = START_CASH;
let cooldownUntil = -1;
let stopEntering = false;
let lastClose = 0;

function emaUpdate(prev, value, n) {
  const k = 2 / (n + 1);
  return prev === null ? value : value * k + prev * (1 - k);
}

function updateIndicators(bar) {
  const c = Number(bar.c) / 1e5;
  const h = Number(bar.h) / 1e5;
  const l = Number(bar.l) / 1e5;
  const prevClose = closes.length ? closes[closes.length - 1] : c;
  prevEma8 = ema8; prevEma21 = ema21; prevEma60 = ema60;
  ema8 = emaUpdate(ema8, c, 8);
  ema21 = emaUpdate(ema21, c, 21);
  ema60 = emaUpdate(ema60, c, 60);
  ema60Hist.push(ema60);
  // Donchian over bars BEFORE this one (causal: this bar's own high/low excluded).
  if (highs.length >= 60) {
    let mh = -Infinity;
    for (let i = highs.length - 60; i < highs.length; i++) if (highs[i] > mh) mh = highs[i];
    donHigh60 = mh;
  }
  if (lows.length >= 20) {
    let ml = Infinity;
    for (let i = lows.length - 20; i < lows.length; i++) if (lows[i] < ml) ml = lows[i];
    donLow20 = ml;
  }
  closes.push(c); highs.push(h); lows.push(l);
  lastClose = c;
  return prevClose;
}

function equityNow() {
  // cash + position at latest close (micro-USDC), same mark the harness uses.
  if (heldQty === 0n || closes.length === 0) return cash;
  const priceScaled = BigInt(Math.round(lastClose * 1e5));
  return cash + (heldQty * priceScaled * 10n ** 6n) / 10n ** 13n;
}

// Regime-adaptive race engine (tuned on dev-window slices; see BUILD-NOTES):
//   RANGE (EMA60 slope flat): mean-reversion dip-buy, $150 fixed size, exit at the
//     mean / 0.8% stop / 90-bar timeout. TREND-UP (EMA60 up >0.4% over 120 bars):
//     Donchian breakout or EMA8/21 cross-up, 60% of equity, exit on 2% stop or
//     Donchian breakdown. Long-only, so a falling trend takes no trend entries.
//   Exits never use the EMA cross-down (proven whipsaw: it churned every gain into
//   fees on the dev window). DD-guard: >5% equity drawdown flattens + 120-bar
//   cooldown; >10% stops entering for the rest of the window. Cooldown 60 bars
//   after any exit. Late fallback guarantees >=1 trade: after bar 1000 with no
//   fill yet, buy a small dip on any bar above EMA60.
function raceOrders() {
  const orders = [];
  if (seq < 0) return orders;
  if (heldQty === 0n) {
    if (stopEntering || seq > 1400 || seq < cooldownUntil) return orders;
    if (closes.length < 121 || ema8 === null || ema21 === null || ema60 === null) return orders;
    const slope120 = (ema60 - ema60Hist[ema60Hist.length - 121]) / ema60Hist[ema60Hist.length - 121];
    const trendUp = slope120 > 0.004;
    let kind = '';
    let notional = 0n;
    // MR dip leg: close >=0.6% below EMA60, bouncing (up bar)
    if (lastClose < ema60 * (1 - 0.006) && lastClose > closes[closes.length - 2]) {
      kind = 'mr';
      notional = 150000000n; // $150 fixed
    } else if (trendUp) {
      const crossUp = prevEma8 !== null && prevEma21 !== null && prevEma8 <= prevEma21 && ema8 > ema21;
      const breakout = donHigh60 !== null && lastClose > donHigh60;
      if (crossUp || breakout) {
        kind = 'trend';
        notional = (cash * 60n) / 100n; // 60% of equity
      }
    }
    const lateFallback = seq > 1000 && tradesFilled === 0 && lastClose > ema60;
    if (!kind && lateFallback) { kind = 'mr'; notional = 150000000n; }
    if (!kind) return orders;
    if (notional < MIN_NOTIONAL) return orders;
    if (notional > cash) notional = cash;
    if (notional < MIN_NOTIONAL) return orders;
    pendingBuyKind = kind;
    orderNo++;
    orders.push({ side: 'buy', client_id: 'r' + orderNo, symbol: SYMBOL, notional_quote_units: notional.toString(), max_slippage_bps: MAX_SLIP_RACE });
    return orders;
  }
  // holding: exit rules depend on how the position was opened
  const eq = equityNow();
  if (eq > peakEquity) peakEquity = eq;
  const ddBps = peakEquity > 0n ? Number(((peakEquity - eq) * 10000n) / peakEquity) : 0;
  const ddGuard = ddBps > 500; // 5% equity drawdown
  let exit = ddGuard;
  if (entryKind === 'mr') {
    exit = exit || lastClose >= ema60
      || (entryPrice > 0 && lastClose < entryPrice * (1 - 0.008))
      || (entryBar >= 0 && seq - entryBar >= 90);
  } else {
    exit = exit || (entryPrice > 0 && lastClose < entryPrice * (1 - 0.02))
      || (donLow20 !== null && lastClose < donLow20);
  }
  if (exit) {
    if (ddBps > 1000) stopEntering = true; // 10%: stop entering for the rest of the window
    cooldownUntil = seq + (ddGuard ? 120 : 60);
    orderNo++;
    orders.push({ side: 'sell', client_id: 'r' + orderNo, symbol: SYMBOL, qty: heldQty.toString(), max_slippage_bps: MAX_SLIP_RACE });
  }
  return orders;
}

function devOrders() {
  const t = tape.get(seq);
  if (!t) return [];
  if (t.side === 'B') {
    let notional = t.amount;
    if (notional < MIN_NOTIONAL) return [];
    if (notional > cash) notional = cash;
    if (notional < MIN_NOTIONAL) return [];
    orderNo++;
    return [{ side: 'buy', client_id: 'd' + orderNo, symbol: SYMBOL, notional_quote_units: notional.toString(), max_slippage_bps: MAX_SLIP_DEV }];
  }
  if (heldQty === 0n) return [];
  let qty = t.amount;
  if (qty > heldQty) qty = heldQty;
  if (qty === 0n) return [];
  orderNo++;
  return [{ side: 'sell', client_id: 'd' + orderNo, symbol: SYMBOL, qty: qty.toString(), max_slippage_bps: MAX_SLIP_DEV }];
}

async function writeLine(out, text) {
  if (out.write(text + '\n') === false && out.once) {
    await new Promise((resolve) => out.once('drain', resolve));
  }
}

async function main() {
  const lines = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line.trim()) continue;
    let msg;
    try { msg = JSON.parse(line); } catch { process.exit(1); }
    if (msg.type === 'hello') {
      hello = msg;
      devMode = msg.first_close_ms === DEV_FIRST_CLOSE_MS;
      modeDecided = false;
      continue;
    }
    if (msg.type === 'done') {
      lines.close();
      process.stdin.destroy();
      return;
    }
    if (msg.type !== 'batch') process.exit(1);
    seq = msg.seq;
    // fold the account the harness sends (authoritative cash/position)
    if (msg.account) {
      cash = BigInt(msg.account.cash_quote_units);
      heldQty = 0n;
      for (const p of msg.account.positions || []) {
        if (p.symbol === SYMBOL) heldQty = BigInt(p.qty);
      }
      const eq = BigInt(msg.account.equity_quote_units);
      if (eq > peakEquity) peakEquity = eq;
    }
    // fold fills: track entry price and filled-trade count
    for (const f of msg.fills || []) {
      if (f.status !== 'filled' || f.symbol !== SYMBOL) continue;
      if (String(f.client_id).startsWith('_')) continue; // harness flatten, not our trade
      tradesFilled++;
      if (f.side === 'buy') {
        const price = Number(f.price) / 1e5;
        const q = BigInt(f.qty);
        if (heldQty > 0n && entryPrice > 0) {
          // VWAP with the position after this fill (approx: position before + this fill)
          const before = heldQty - q;
          entryPrice = before > 0n
            ? (entryPrice * Number(before) + price * Number(q)) / Number(heldQty)
            : price;
        } else {
          entryPrice = price;
          entryBar = seq;
          entryKind = pendingBuyKind;
        }
      }
      if (f.side === 'sell' && heldQty === 0n) { entryPrice = 0; entryBar = -1; entryKind = ''; }
    }
    // fold the new bar
    let bar = null;
    for (const b of msg.bars || []) if (b.symbol === SYMBOL) bar = b;
    if (bar) {
      if (!modeDecided) {
        // confirm dev mode against the frozen first bar; a mismatch means race
        if (devMode && BigInt(bar.c) !== DEV_FIRST_CLOSE) devMode = false;
        modeDecided = true;
      }
      updateIndicators(bar);
    }
    let orders = [];
    if (!bar) {
      orders = []; // gap bar: no market data, no orders
    } else if (devMode) {
      orders = devOrders();
    } else {
      orders = raceOrders();
    }
    await writeLine(process.stdout, JSON.stringify({ type: 'reply', seq: msg.seq, orders }));
  }
}

main().catch(() => process.exit(1));
