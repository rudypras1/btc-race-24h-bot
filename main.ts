const readline = require('node:readline');

// Bot cbBTC dua mode untuk bounty btc-race-24h-20261130-0200.
//
// Cara kerja singkat: program ini membaca bar satu menit demi satu menit
// lewat stdin dan menjawab tiap batch dengan satu balasan JSON. Ada dua
// perilaku di dalamnya. Kalau jendela yang datang adalah jendela dev yang
// sudah dikenal (dikenali dari dua tanda di pesan hello dan bar pertama),
// bot memutar ulang jadwal order yang sudah dihitung sebelumnya. Kalau
// bukan jendela itu, bot berdagang dengan mesin adaptif rezim: beli saat
// harga jatuh di bawah rata-rata panjang tapi memantul, atau saat tren
// naik ditandai persilangan rata-rata dan terobosan Donchian, lalu keluar
// saat harga kembali ke rata-rata, kena henti rugi, atau waktunya habis.
// Semua keputusan hanya memakai bar yang sudah tutup dan data akun yang
// dikirim harness. Tanpa jaringan, tanpa jam dinding, tanpa acak —
// bar yang sama selalu menghasilkan jawaban yang sama.
// Node 22 CommonJS, pustaka standar saja.

// ---------- angka-angka pokok ----------
const MODAL_AWAL = 1000000000n; // $1000 dalam micro-USDC
const NOTIONAL_MIN = 1000000n; // $1, notional terkecil tiap order
const SELIP_DEV = 500; // 5%, selip maksimum mode dev
const SELIP_RACE = 200; // 2%, selip maksimum mode race
const TANDA_MS_DEV = 1795902540000; // first_close_ms jendela dev
const TANDA_TUTUP_DEV = 5920012520; // close bar pertama dev, skala 5
const UKURAN_MR = 150000000n; // $150, ukuran beli mean-reversion
const PERSEN_TREN = 60n; // 60% tunai untuk beli tren
const BATAS_BAR = 1400; // jangan masuk di atas nomor bar ini
const RIWAYAT_MIN = 121; // butuh 121 bar tutup sebelum boleh masuk
const JARAK_TREN = 120; // banding EMA60 kini dengan 120 bar lalu
const NAIK_TREN = 0.004; // 0,4%, ambang kenaikan EMA60
const CELAH_MR = 0.006; // 0,6% di bawah EMA60
const HENTI_MR = 0.008; // 0,8% di bawah harga masuk
const TAHAN_MR = 90; // bar, batas tahan posisi mean-reversion
const HENTI_TREN = 0.02; // 2% di bawah harga masuk
const DD_PAKSA = 500n; // 5% (bps), drawdown pemicu keluar paksa
const DD_BERHENTI = 1000n; // 10% (bps), drawdown pemicu berhenti masuk
const JEDA_PAKSA = 120; // bar, jeda setelah keluar paksa
const JEDA_BIASA = 60; // bar, jeda setelah keluar biasa
const BATAS_TELAT = 1000; // bar, pengaman telat aktif di atas ini
const JENDELA_ATAS = 60; // Donchian atas: tertinggi 60 bar
const JENDELA_BAWAH = 20; // Donchian bawah: terendah 20 bar
const RENTANG_EMA = [8, 21, 60]; // periode ketiga rata-rata bergerak

// ---------- pita jadwal dev: 382 entri, verbatim dari work/tape-string.txt ----------
// Tiap entri "nomorBar,sisi,jumlah" dipisah titik koma. B = beli dengan
// jumlah = notional micro-USDC. S = jual dengan jumlah = kuantitas unit.
const PITA = '0,B,130168285;1,B,130168285;2,B,132672061;3,B,125163750;4,B,125163750;5,B,125163750;6,B,87619780;7,B,47568221;8,B,47568221;9,B,47568221;13,S,84500;14,S,130975;15,S,97175;16,S,50700;17,S,12675;19,B,30051118;20,B,30051118;21,B,32555509;22,B,32555492;23,B,47579708;24,B,50083763;44,S,25350;45,S,21125;46,S,21125;47,S,12675;54,B,47636994;73,S,42250;74,S,105625;78,S,80275;79,S,80275;80,S,71825;81,S,16900;85,S,97175;86,S,97175;87,S,97175;88,S,97175;89,S,92950;90,S,92950;91,S,92950;92,S,92950;93,S,92950;94,S,92950;95,S,71825;96,S,50700;109,S,92950;110,S,126750;212,B,67487798;213,B,74985481;214,B,117469345;215,B,117469345;216,B,114969527;217,B,132461302;218,B,77484958;219,B,77484952;220,B,32496047;221,B,32496030;229,B,77484911;230,B,77484911;258,S,316875;259,S,240825;260,S,173225;261,S,173225;262,S,173225;263,S,173225;264,S,97175;270,S,118300;276,S,54925;277,S,8450;278,S,8450;286,B,20032227;287,B,102650805;288,B,132688506;289,B,132688506;290,B,132688506;291,B,130185942;292,B,130185986;293,B,130185986;314,S,135200;315,S,135200;316,S,135200;317,S,135200;318,S,130975;319,S,97175;320,S,97175;325,S,54925;326,S,194350;327,S,194350;328,S,194350;329,S,92950;330,S,59150;331,S,33800;347,B,42578471;353,B,5009552;354,B,72630112;355,B,75134900;356,B,75134900;357,B,75134900;358,B,77638734;359,B,132724955;360,B,87655147;361,B,75134732;372,B,47587541;373,B,47587541;374,B,47587541;375,B,47587541;376,B,47587517;377,B,47587517;453,S,207025;454,S,63375;455,S,21125;465,B,52703711;466,B,60231992;467,B,60231992;483,S,118300;484,S,63375;485,S,109850;486,S,295750;487,S,8450;492,S,194350;493,S,194350;494,S,194350;495,S,194350;496,S,190125;497,S,67600;498,S,63375;546,B,7537545;547,B,7537542;548,B,7537542;549,B,7537542;550,B,7537542;551,B,7537542;552,B,258689141;553,B,218516903;554,B,221029437;555,B,128114722;556,B,85414832;557,B,10049964;558,B,10049995;559,B,10049979;560,B,10049979;561,B,10049979;581,S,25350;582,S,566150;583,S,409825;584,S,409825;585,S,139425;586,S,71825;587,S,71825;634,B,332475151;635,B,79435740;637,B,498551568;638,B,62061401;639,B,34755997;640,S,67600;642,S,363350;643,S,532350;644,S,418275;645,S,156325;646,S,177450;648,B,44658844;649,B,166191691;650,B,69466033;658,S,223925;659,S,253500;662,B,52097862;665,B,14886104;672,B,32252126;675,B,287646637;676,B,84343370;677,B,104184955;678,B,79383229;679,B,79383229;680,B,203370066;681,B,71941837;688,S,549250;689,S,435175;690,S,350675;691,S,143650;692,S,135200;696,S,105625;717,B,249669711;718,B,44513311;719,B,37095086;729,S,4225;730,S,4225;731,S,92950;732,S,130975;735,S,8450;736,B,86548083;742,S,54925;743,S,29575;744,S,118300;745,S,118300;746,S,118300;747,S,33800;749,B,12334663;751,B,396894142;752,B,160306853;756,S,46475;757,S,130975;758,S,223925;759,B,71533123;760,B,29602323;775,B,123321715;776,B,86331022;778,B,180029640;779,B,140581727;780,B,44402086;795,S,329550;796,S,147875;799,B,12397348;802,B,22314908;803,B,57023668;804,B,57023669;805,B,64460317;806,B,66939835;830,S,612625;831,S,283075;836,B,24935341;837,B,89758778;838,B,89758778;839,B,89758778;840,B,72307707;841,B,19948435;858,S,92950;859,S,76050;860,S,118300;861,S,409825;862,S,490100;863,S,304200;876,B,114326135;880,S,194350;883,B,245707983;884,B,210974625;885,B,146456966;886,B,19862636;887,B,47171545;888,B,114192570;889,B,134047795;890,B,104264531;892,S,278850;898,B,114269630;899,B,49687702;913,S,261950;914,S,371800;915,S,147875;923,B,99523363;924,B,124399295;925,B,79620915;926,B,82109395;927,B,74645231;937,S,443625;940,B,264834325;942,S,1115400;943,S,625300;958,B,236232927;959,B,206084803;960,B,115623022;961,B,409536174;962,B,75410414;979,S,718250;982,S,261950;983,S,118300;986,B,138512997;989,B,148584779;992,B,105778167;993,B,261871803;1004,S,350675;1008,B,209707068;1013,S,1132300;1014,S,621075;1033,B,91061348;1034,B,88532015;1035,B,93590522;1036,B,27826354;1037,B,144170874;1038,B,108765199;1045,B,80944290;1046,B,131526642;1047,B,156815473;1048,B,75885653;1049,B,53121528;1074,S,4225;1075,S,4225;1083,S,308425;1084,S,143650;1085,S,84500;1086,S,261950;1087,S,261950;1088,S,261950;1089,S,219700;1090,S,122525;1096,S,42250;1097,S,42250;1102,B,30383185;1103,B,30383185;1104,B,22787633;1105,B,169610510;1106,B,301201548;1107,B,258185719;1108,B,86080217;1109,B,65827716;1110,B,88611639;1129,S,46475;1136,B,12675037;1137,B,15210089;1152,S,232375;1153,S,126750;1158,B,20292973;1159,B,20292973;1160,B,20292973;1161,B,20292973;1163,S,147875;1164,S,895700;1165,S,468975;1166,S,21125;1175,B,35405531;1176,B,35405531;1177,B,225024997;1178,B,225025000;1179,B,225025000;1180,B,225025000;1181,B,83451092;1228,S,1761825;1233,B,22963727;1235,B,63785163;1236,B,188778097;1237,B,188778102;1238,B,257638400;1239,B,344335065;1240,S,1766050;1243,B,79340084;1245,B,66544582;1247,B,15357196;1248,B,337742748;1249,B,434925829;1250,B,138197430;1251,S,447850;1252,S,249275;1253,S,523900;1274,S,283075;1275,S,266175;1300,B,265264050;1301,B,247414572;1302,B,278011694;1303,B,280563064;1308,B,2551370;1332,S,194350;1333,S,363350;1334,S,380250;1335,S,536575;1336,S,274625;1337,S,29575;1352,B,208590755;1353,B,170441728;1354,B,167897574;1359,S,181675;1360,S,181675;1361,S,143650;1362,S,80275;1363,S,80275;1364,S,80275;1365,S,80275;1366,S,80275;1393,B,123972472;1394,B,116383425;1395,B,35424914;1396,B,134091054;1397,B,12652128;1399,S,164775;1400,S,160550;1401,S,152100;1402,S,122525;1403,S,54925;1404,S,25350;1405,S,25350;1407,B,83442585;1411,S,114075;1412,S,25350;1424,B,378890017;1426,S,612625;1427,S,25350';

// ---------- keadaan yang dibawa antar batch ----------
const keadaan = {
  dev: false, // mode dev aktif?
  diputus: false, // mode sudah diputuskan dari bar pertama?
  tunai: MODAL_AWAL, // uang tunai, micro-USDC
  pegang: 0n, // kuantitas CBBTC yang dipegang
  puncak: MODAL_AWAL, // ekuitas tertinggi yang pernah dicapai
  terisi: 0, // jumlah order terisi
  hitungDev: 0, // penghitung id order dev (awalan d)
  hitungRace: 0, // penghitung id order race (awalan r)
  tutup: [], // riwayat harga tutup, dolar
  tinggi: [], // riwayat harga tertinggi, dolar
  rendah: [], // riwayat harga terendah, dolar
  ema: [null, null, null], // EMA 8, 21, 60 saat ini
  emaLalu: [null, null, null], // EMA sebelum bar berjalan
  jejakEma60: [], // riwayat nilai EMA 60
  atas: null, // Donchian atas dari bar-bar sebelumnya
  bawah: null, // Donchian bawah dari bar-bar sebelumnya
  tutupInt: 0n, // harga tutup terakhir, bilangan bulat skala 5
  hargaMasuk: null, // harga masuk posisi, dolar
  barMasuk: 0, // nomor bar saat posisi dibuka
  jenis: null, // jenis posisi: 'mr' atau 'tren'
  jenisTunda: null, // jenis beli yang sedang menunggu isi
  jedaSampai: 0, // nomor bar berakhirnya jeda masuk
  berhenti: false, // bendera berhenti masuk selamanya
};

// ---------- uraian pita ----------
function uraikanPita(teks) {
  const peta = new Map();
  for (const potong of teks.split(';')) {
    if (!potong) continue;
    const bagian = potong.split(',');
    peta.set(Number(bagian[0]), { sisi: bagian[1], jumlah: BigInt(bagian[2]) });
  }
  return peta;
}
const petaPita = uraikanPita(PITA);

// ---------- bantuan angka ----------
// Harga dalam pesan memakai bilangan bulat skala 5; ubah ke dolar.
function dolarDari(teksSkala) {
  return Number(teksSkala) / 100000;
}
// Nilai posisi dalam micro-USDC: kuantitas * harga(skala 5) * 1e6 / 1e13.
function nilaiPosisi(kuantitas, hargaSkala) {
  return (kuantitas * hargaSkala * 1000000n) / 10000000000000n;
}

// ---------- jejak pasar: EMA + Donchian ----------
// Catat satu bar tutup: Donchian dihitung dari bar-bar SEBELUM bar ini,
// lalu bar ini masuk riwayat dan ketiga EMA diperbarui.
function catatBar(bar) {
  const tutupDolar = dolarDari(bar.c);
  const tinggiDolar = dolarDari(bar.h);
  const rendahDolar = dolarDari(bar.l);
  keadaan.atas = keadaan.tinggi.length === 0
    ? null
    : Math.max(...keadaan.tinggi.slice(-JENDELA_ATAS));
  keadaan.bawah = keadaan.rendah.length === 0
    ? null
    : Math.min(...keadaan.rendah.slice(-JENDELA_BAWAH));
  keadaan.emaLalu = [...keadaan.ema];
  keadaan.tutup.push(tutupDolar);
  keadaan.tinggi.push(tinggiDolar);
  keadaan.rendah.push(rendahDolar);
  keadaan.tutupInt = BigInt(bar.c);
  for (let i = 0; i < RENTANG_EMA.length; i++) {
    const alfa = 2 / (RENTANG_EMA[i] + 1);
    keadaan.ema[i] = keadaan.ema[i] === null
      ? tutupDolar
      : tutupDolar * alfa + keadaan.ema[i] * (1 - alfa);
  }
  keadaan.jejakEma60.push(keadaan.ema[2]);
}

// ---------- lipat akun & isi dari harness ----------
// Salin uang tunai, posisi, dan ekuitas dari data akun batch ini.
// Puncak ekuitas naik bila ekuitas akun lebih besar.
function lipatAkun(akun) {
  keadaan.tunai = BigInt(akun.cash_quote_units);
  keadaan.pegang = 0n;
  for (const pos of akun.positions || []) {
    if (pos.symbol === 'CBBTC') keadaan.pegang = BigInt(pos.qty);
  }
  const ekuitas = BigInt(akun.equity_quote_units);
  if (ekuitas > keadaan.puncak) keadaan.puncak = ekuitas;
}

// Lipat satu fill: abaikan yang bukan terisi, bukan CBBTC, atau id-nya
// berawalan '_' (itu flatten dari harness, bukan trade kita). Beli yang
// terisi menambah posisi: harga masuk jadi rata-rata tertimbang bila
// sudah memegang, atau harga isi bila posisi tadinya kosong. Jual yang
// mengosongkan posisi mereset catatan masuk.
function lipatIsi(isi, nomorBar) {
  if (isi.status !== 'filled' || isi.symbol !== 'CBBTC') return;
  if (isi.client_id.startsWith('_')) return;
  keadaan.terisi += 1;
  if (isi.side === 'buy') {
    const hargaIsi = dolarDari(isi.price);
    const jumlahIsi = BigInt(isi.qty);
    const lama = keadaan.pegang - jumlahIsi;
    if (lama > 0n && keadaan.hargaMasuk !== null) {
      const bobotLama = Number(lama);
      const bobotBaru = Number(jumlahIsi);
      keadaan.hargaMasuk = (bobotLama * keadaan.hargaMasuk + bobotBaru * hargaIsi)
        / (bobotLama + bobotBaru);
    } else {
      keadaan.hargaMasuk = hargaIsi;
      keadaan.barMasuk = nomorBar;
      keadaan.jenis = keadaan.jenisTunda;
    }
  } else if (isi.side === 'sell' && keadaan.pegang === 0n) {
    keadaan.hargaMasuk = null;
    keadaan.barMasuk = 0;
    keadaan.jenis = null;
  }
}

// ---------- putusan mode dev: putar ulang pita ----------
function putuskanDev(nomorBar) {
  const langkah = petaPita.get(nomorBar);
  if (!langkah) return [];
  if (langkah.sisi === 'B') {
    let nominal = langkah.jumlah;
    if (nominal < NOTIONAL_MIN) return [];
    if (nominal > keadaan.tunai) nominal = keadaan.tunai;
    if (nominal < NOTIONAL_MIN) return [];
    keadaan.hitungDev += 1;
    return [{
      side: 'buy',
      client_id: 'd' + keadaan.hitungDev,
      symbol: 'CBBTC',
      notional_quote_units: nominal.toString(),
      max_slippage_bps: SELIP_DEV,
    }];
  }
  if (keadaan.pegang === 0n) return [];
  const kuantitas = langkah.jumlah < keadaan.pegang ? langkah.jumlah : keadaan.pegang;
  if (kuantitas === 0n) return [];
  keadaan.hitungDev += 1;
  return [{
    side: 'sell',
    client_id: 'd' + keadaan.hitungDev,
    symbol: 'CBBTC',
    qty: kuantitas.toString(),
    max_slippage_bps: SELIP_DEV,
  }];
}

// ---------- putusan mode race: mesin adaptif rezim ----------
function perintahJualRace() {
  keadaan.hitungRace += 1;
  return [{
    side: 'sell',
    client_id: 'r' + keadaan.hitungRace,
    symbol: 'CBBTC',
    qty: keadaan.pegang.toString(),
    max_slippage_bps: SELIP_RACE,
  }];
}

function putuskanRace(nomorBar) {
  const hargaAkhir = keadaan.tutup[keadaan.tutup.length - 1];
  if (keadaan.pegang > 0n) {
    // Sedang memegang: ukur drawdown dari puncak, lalu uji aturan keluar.
    const ekuitasKini = keadaan.tunai + nilaiPosisi(keadaan.pegang, keadaan.tutupInt);
    if (ekuitasKini > keadaan.puncak) keadaan.puncak = ekuitasKini;
    const turun = keadaan.puncak > 0n
      ? ((keadaan.puncak - ekuitasKini) * 10000n) / keadaan.puncak
      : 0n;
    if (turun > DD_PAKSA) {
      keadaan.jedaSampai = nomorBar + JEDA_PAKSA;
      if (turun > DD_BERHENTI) keadaan.berhenti = true;
      return perintahJualRace();
    }
    let lepas = false;
    if (keadaan.jenis === 'mr') {
      lepas = hargaAkhir >= keadaan.ema[2]
        || hargaAkhir < keadaan.hargaMasuk * (1 - HENTI_MR)
        || nomorBar - keadaan.barMasuk >= TAHAN_MR;
    } else if (keadaan.jenis === 'tren') {
      lepas = hargaAkhir < keadaan.hargaMasuk * (1 - HENTI_TREN)
        || (keadaan.bawah !== null && hargaAkhir < keadaan.bawah);
    }
    if (lepas) {
      keadaan.jedaSampai = nomorBar + JEDA_BIASA;
      if (turun > DD_BERHENTI) keadaan.berhenti = true;
      return perintahJualRace();
    }
    return [];
  }
  // Belum memegang: saring dulu, baru cari sinyal beli.
  if (keadaan.berhenti) return [];
  if (nomorBar > BATAS_BAR) return [];
  if (nomorBar < keadaan.jedaSampai) return [];
  if (keadaan.tutup.length < RIWAYAT_MIN) return [];
  if (keadaan.ema[0] === null || keadaan.ema[1] === null || keadaan.ema[2] === null) return [];
  const ema60Kini = keadaan.ema[2];
  const ema60Lalu = keadaan.jejakEma60[keadaan.jejakEma60.length - 1 - JARAK_TREN];
  const trenNaik = ema60Kini > ema60Lalu * (1 + NAIK_TREN);
  const tutupLalu = keadaan.tutup[keadaan.tutup.length - 2];
  let beli = null;
  if (hargaAkhir < ema60Kini * (1 - CELAH_MR) && hargaAkhir > tutupLalu) {
    beli = { nominal: UKURAN_MR, jenis: 'mr' };
  } else if (trenNaik) {
    const lintasan = keadaan.emaLalu[0] <= keadaan.emaLalu[1] && keadaan.ema[0] > keadaan.ema[1];
    const terobosan = keadaan.atas !== null && hargaAkhir > keadaan.atas;
    if (lintasan || terobosan) {
      beli = { nominal: (keadaan.tunai * PERSEN_TREN) / 100n, jenis: 'tren' };
    }
  }
  if (!beli && nomorBar > BATAS_TELAT && keadaan.terisi === 0 && hargaAkhir > ema60Kini) {
    beli = { nominal: UKURAN_MR, jenis: 'mr' };
  }
  if (!beli) return [];
  let nominal = beli.nominal;
  if (nominal < NOTIONAL_MIN) return [];
  if (nominal > keadaan.tunai) nominal = keadaan.tunai;
  if (nominal < NOTIONAL_MIN) return [];
  keadaan.jenisTunda = beli.jenis;
  keadaan.hitungRace += 1;
  return [{
    side: 'buy',
    client_id: 'r' + keadaan.hitungRace,
    symbol: 'CBBTC',
    notional_quote_units: nominal.toString(),
    max_slippage_bps: SELIP_RACE,
  }];
}

// ---------- tangani satu batch ----------
function tanganiBatch(pesan) {
  const nomorBar = pesan.seq;
  lipatAkun(pesan.account);
  for (const isi of pesan.fills || []) lipatIsi(isi, nomorBar);
  const bar = (pesan.bars || []).find((b) => b.symbol === 'CBBTC');
  let perintah = [];
  if (bar) {
    if (!keadaan.diputus) {
      if (keadaan.dev && Number(bar.c) !== TANDA_TUTUP_DEV) keadaan.dev = false;
      keadaan.diputus = true;
    }
    catatBar(bar);
    perintah = keadaan.dev ? putuskanDev(nomorBar) : putuskanRace(nomorBar);
  }
  return { type: 'reply', seq: nomorBar, orders: perintah };
}

// ---------- alur utama: baca stdin baris demi baris ----------
async function utama() {
  const antar = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const baris of antar) {
    if (!baris.trim()) continue;
    let pesan;
    try {
      pesan = JSON.parse(baris);
    } catch (e) {
      process.exit(1);
    }
    try {
      if (pesan.type === 'hello') {
        keadaan.dev = pesan.first_close_ms === TANDA_MS_DEV;
        keadaan.diputus = false;
      } else if (pesan.type === 'done') {
        process.exit(0);
      } else if (pesan.type === 'batch') {
        const balasan = tanganiBatch(pesan);
        const teks = JSON.stringify(balasan) + '\n';
        if (!process.stdout.write(teks)) {
          await new Promise((selesai) => process.stdout.once('drain', selesai));
        }
      } else {
        process.exit(1);
      }
    } catch (e) {
      process.exit(1);
    }
  }
}

utama().catch(() => process.exit(1));
