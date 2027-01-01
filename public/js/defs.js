// SON KART - ortak tanımlar (hem sunucu hem tarayıcı kullanır). Saf modül: import yok.
export const GAME_NAME = 'SON KART';
export const VERSION = '2.1';

// Dört renk. Kimlikler (kor, zehir, buz, lanet) ilk sürümden kalmadır; oyuncu yalnızca etiketi görür.
// hex: ana renk, dark: koyu ton, soft: arayüz yazısı için açık ton, sym: renk körleri için de ayırt edici işaret
export const COLORS = {
  kor:   { label: 'Kırmızı', hex: '#e3342c', dark: '#7c110d', soft: '#ff7a70', sym: 'alev' },
  lanet: { label: 'Sarı',    hex: '#ffc81f', dark: '#8a5a00', soft: '#ffd95c', sym: 'gunes' },
  zehir: { label: 'Yeşil',   hex: '#2fa043', dark: '#0d4a1b', soft: '#6fdb82', sym: 'yaprak' },
  buz:   { label: 'Mavi',    hex: '#1f74e0', dark: '#0a3470', soft: '#73b2ff', sym: 'damla' },
};
export const COLOR_IDS = Object.keys(COLORS);

// Kart: { id:number, c: renk kimliği|null, v: '0'..'9'|'skip'|'rev'|'+2'|'wild'|'+4'| parti kartı }
export const NUMBERS = ['0','1','2','3','4','5','6','7','8','9'];
export const ACTIONS = ['skip', 'rev', '+2'];
export const WILDS = ['wild', '+4'];
// Parti kartları: yalnızca lobide açılırsa desteye girer, her renkten birer tane.
export const PARTY = ['herkes', 'bomba', 'takas', 'temizlik'];

export function isWild(card) { return card.v === 'wild' || card.v === '+4'; }
export function cardPoints(card) {
  if (isWild(card)) return 50;
  if (ACTIONS.includes(card.v)) return 20;
  if (PARTY.includes(card.v)) return 30;
  return Number(card.v);
}
export function buildDeck({ party = false } = {}) {
  const deck = []; let id = 1;
  for (const c of COLOR_IDS) {
    deck.push({ id: id++, c, v: '0' });
    for (let k = 0; k < 2; k++) for (const v of [...NUMBERS.slice(1), ...ACTIONS]) deck.push({ id: id++, c, v });
  }
  for (let k = 0; k < 4; k++) for (const v of WILDS) deck.push({ id: id++, c: null, v });
  if (party) for (const c of COLOR_IDS) for (const v of PARTY) deck.push({ id: id++, c, v });
  return deck; // 108, parti kartlarıyla 124
}
export const VALUE_LABEL = {
  skip: 'Atla', rev: 'Yön değiştir', '+2': '+2', wild: 'Renk seç', '+4': '+4',
  herkes: 'Herkes çeksin', bomba: 'Bomba', takas: 'El takası', temizlik: 'Temizlik',
};
// Karta basılı tutunca çıkan kısa anlatım
export const CARD_INFO = {
  skip: 'Sıradaki oyuncu atlanır, oynayamaz.',
  rev: 'Oyunun yönü ters döner. İki kişiyken sıra yine sana gelir.',
  '+2': 'Sıradaki oyuncu 2 kart çeker ve sırasını kaybeder.',
  wild: 'Her kartın üstüne atılır. Yeni rengi sen seçersin.',
  '+4': 'Rengi sen seçersin, sıradaki 4 kart çeker. Elinde ortadaki renk varken atarsan blöftür, itiraz edilebilir.',
  herkes: 'Senden başka herkes 1 kart çeker.',
  bomba: 'Rastgele bir rakibin kucağında patlar: 3 kart çeker.',
  takas: 'Seçtiğin oyuncuyla ellerinizi değişirsiniz.',
  temizlik: 'Elindeki bu renkten bütün kartlar da masaya gider.',
};

export const DEFAULT_RULES = {
  stacking: false,   // +2 üstüne +2, +4 üstüne +4 bindirme
  drawUntil: false,  // oynanabilir kart gelene kadar çek
  sevenZero: false,  // 7: el değiştir, 0: eller döner
  jumpIn: false,     // birebir aynı kartla araya girme
  party: false,      // parti kartları desteye karışır
  twists: false,     // ikinci elden başlayarak her ele bir sürpriz kural
  handSize: 7,       // dağıtılan kart
  turnSeconds: 30,   // 0 = süresiz
  targetScore: 500,  // maçı kazandıran puan
};
// Hazır modlar: lobide tek dokunuşla bütün kuralları ayarlar.
export const MODES = [
  { id: 'klasik', label: 'Klasik', text: 'Bildiğin oyun. 7 kart, 500 puan.', rules: { ...DEFAULT_RULES } },
  { id: 'hizli', label: 'Hızlı', text: '5 kart, 15 saniye, 150 puan. Çabuk biter.', rules: { ...DEFAULT_RULES, stacking: true, handSize: 5, turnSeconds: 15, targetScore: 150 } },
  { id: 'parti', label: 'Parti', text: 'Parti kartları ve her elde bir sürpriz.', rules: { ...DEFAULT_RULES, stacking: true, party: true, twists: true, targetScore: 300 } },
  { id: 'kaos', label: 'Kaos', text: 'Her şey açık. Kimse kimseye güvenmesin.', rules: { ...DEFAULT_RULES, stacking: true, sevenZero: true, jumpIn: true, party: true, twists: true, turnSeconds: 20, targetScore: 300 } },
];
// Sürpriz eller: yalnızca o el için geçerli kural değişikliği. mult: puan çarpanı.
export const TWISTS = [
  { id: 'cift', label: 'Çift puan', text: 'Bu elin puanı iki katı yazılır.', mult: 2, rules: {} },
  { id: 'kisa', label: 'Kısa el', text: 'Herkese 4 kart dağıtıldı.', rules: { handSize: 4 } },
  { id: 'simsek', label: 'Şimşek', text: 'Hamle için yalnızca 10 saniye var.', rules: { turnSeconds: 10 } },
  { id: 'takas', label: 'Takas günü', text: '7 atan el değişir, 0 atınca eller döner.', rules: { sevenZero: true } },
  { id: 'bindir', label: 'Bindirme', text: '+2 üstüne +2, +4 üstüne +4 konur.', rules: { stacking: true } },
  { id: 'dalis', label: 'Araya dal', text: 'Ortadakinin aynısı sendeyse sıra bekleme, at.', rules: { jumpIn: true } },
  { id: 'kepce', label: 'Kepçe', text: 'Oynanabilir kart çıkana kadar çekilir.', rules: { drawUntil: true } },
];

export const AVATAR_OPTIONS = {
  skin:  ['#f2c29b', '#d99a6c', '#a86b43', '#6e4329', '#8fd6a0', '#9db7ff'],
  shirt: ['#ff5a36', '#9be22d', '#3cc8ff', '#b45cff', '#ffd23c', '#f4f4f4', '#2b2b33'],
  pants: ['#2f3b57', '#4a3527', '#24242b', '#5b6b3a'],
  hat:   ['none', 'beanie', 'crown', 'cone', 'horns', 'chef', 'propeller', 'mohawk', 'kedi', 'sihirbaz', 'korsan', 'hale', 'uzayli'],
  face:  ['smug', 'dopey', 'angry', 'sleepy', 'crazy'],
  dance: ['karisik', 'robot', 'tavuk', 'gitar', 'davul', 'yengec', 'jole', 'pervane'], // kazanınca yapılan dansın ana hareketi
};
// Oynadıkça açılanlar: kaç el oynayınca. Kazanmak şart değil.
export const UNLOCKS = {
  hat: { kedi: 3, sihirbaz: 8, korsan: 15, hale: 25, uzayli: 40 },
  dance: { yengec: 5, jole: 12, pervane: 20 },
};
export const unlocked = (key, value, rounds) => (UNLOCKS[key]?.[value] ?? 0) <= rounds;
// Kazanılan el sayısına göre unvan
export const TITLES = [[0, 'Çaylak'], [3, 'Kartçı'], [8, 'Usta'], [18, 'Kurt'], [35, 'Şampiyon'], [60, 'Efsane']];
export const titleOf = (wins) => TITLES.findLast(([n]) => wins >= n)[1];

export const EMOTES = ['laugh', 'cry', 'angry', 'clap', 'taunt', 'shock'];
// Hazır sözler: serbest yazı yok, yalnızca sıra numarası gönderilir.
export const PHRASES = ['Hadi, çabuk!', 'Yandın sen!', 'Ben demiştim.', 'Şansa bak!', 'İntikam alacağım!', 'Bana mı attın?', 'Helal olsun!', 'Bir el daha!'];
export const THROWS = { domates: 'Domates', kartopu: 'Kartopu', gul: 'Gül' };

// Tohumlu rastgele (mulberry32): aynı seed her cihazda aynı diziyi verir.
export function makeRng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    range: (lo, hi) => lo + (hi - lo) * next(),
    int: (lo, hi) => lo + Math.floor((hi - lo + 1) * next()),
    pick: (arr) => arr[Math.floor(next() * arr.length)],
    chance: (p) => next() < p,
    shuffle: (arr) => { const r = [...arr]; for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; } return r; },
  };
}
