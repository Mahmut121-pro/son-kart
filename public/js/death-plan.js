// SON KART - ölüm planlayıcı. Saf modül (yalnızca defs.js): sunucu üretir, her cihaz aynı planı oynatır.
// Plan küçük ve JSON'a çevrilebilir. Sahnedeki her rastgelelik plan.seed'den türetilir.
import { makeRng } from './defs.js';

// label: kısa ad. n: "fark etme" ağırlıkları [habersiz, donup kalır, kaçmaya çalışır]. c: altyazılar.
const TABLE = {
  piyano: { label: 'Gökten piyano', n: [3, 4, 3], c: ['Son nota biraz ağır geldi.', 'Piyano çaldı. Kafasına.', 'Konser iptal, dinleyici ezik.', 'Do, re, mi, küt.', 'Müziğin altında kaldı, kelimenin tam anlamıyla.', 'Bis isteyen olmadı.'] },
  arac: { label: 'Freni patlak kamyonet', n: [2, 4, 5], c: ['Yol verseydi yaşıyordu.', 'Kaputu yakından inceledi.', 'Yaya geçidi yoktu, yaya da kalmadı.', 'Sağa baktı, sola baktı, öne bakmadı.', 'Ücretsiz servis, tek yön.', 'Plakayı alnından okuyabilirsiniz.'] },
  top: { label: 'Canlı gülle', n: [2, 5, 1], c: ['Uçuş kısa, iniş duvar.', 'Duvarla tanıştı, çabuk kaynaştılar.', 'Uçak modu: açık. İniş takımı: yok.', 'Yeni duvar kâğıdımız geldi.', 'Barut kokusu ona yakışmadı.', 'Kendini duvara astı, sanat dediler.'] },
  yay: { label: 'Dev yay', n: [4, 3, 1], c: ['Hop dedik, düştü.', 'Çıkışı güzeldi, inişi puan alamadı.', 'Zıpla zıpla bitti.', 'Tavana selam söyledi.', 'Yerçekimi son sözü söyledi.', 'Üç kere sekti, dördüncüde vazgeçti.'] },
  gulle: { label: 'Yıkım güllesi', n: [3, 4, 3], c: ['Yıkım ruhsatı onun adına çıkmış.', 'Gülle gülerek geldi.', 'Kentsel dönüşüme girdi.', 'Bir gitti, bir geldi, bir daha gitti.', 'Salıncak sanmıştı.', 'Depreme dayanıklıymış, gülleye değilmiş.'] },
  testere: { label: 'Yer testeresi', n: [2, 4, 4], c: ['İkiye bölündü, kararsızdı zaten.', 'Ölçtü, biçti, biçildi.', 'Marangoz hatası.', 'Yarısı kazandı sayılır mı?', 'Kısa kestik.', 'Paça boyu biraz fazla alındı.'] },
  yildirim: { label: 'Kişiye özel yıldırım', n: [4, 4, 1], c: ['Şarjı fazla geldi.', 'Yüzde yüz doldu, sonra patladı.', 'Hava parçalı bulutlu, kendisi de parçalı.', 'Fişe takılmadan çalıştı.', 'Elektrik faturası ailesine gönderildi.', 'Kısa devre, kısa ömür.'] },
  meteor: { label: 'Cep meteoru', n: [2, 4, 4], c: ['Dilek tuttu, yıldız duydu.', 'Dinozorlar da böyle başlamıştı.', 'Uzaydan paket geldi, imza atamadı.', 'Gökbilimciler onu işaret etmişti.', 'Kayan yıldız kaymadı, tam isabet.', 'Bin yılda bir olur, bugün oldu.'] },
  yumruk: { label: 'Yer altından yumruk', n: [5, 3, 1], c: ['Alttan aldı, alttan yedi.', 'Yer yerinden oynadı, çenesi de.', 'Zemin kattan şikâyet var.', 'Aparkat, asansör niyetine.', 'Toprak ananın eli ağırmış.', 'Alt komşu gürültüden bıkmış.'] },
  kazik: { label: 'Dikenli sürpriz', n: [4, 4, 1], c: ['Kazığı yedi.', 'Süzgeç oldu.', 'Akupunktur biraz abartıldı.', 'Yerde bir şey var demiştik.', 'Kürdan sanmıştı.', 'Hava alıyor artık.'] },
  roket: { label: 'Sırtta roket', n: [2, 4, 3], c: ['Uzay programı bütçesiz kaldı.', 'Kalkış iyiydi, rota yoktu.', 'Fitili kendisi yaktı, inkâr ediyor.', 'Acelesi vardı.', 'Yörüngeye değil, bir yerlere girdi.', 'Üç, iki, bir, yok.'] },
  balon: { label: 'Balon gezisi', n: [4, 3, 1], c: ['Hafif takıldı, ağır düştü.', 'Uçan balon, inen kütle.', 'Manzara güzeldi, süresi kısaydı.', 'Pat etti, sonra küt etti.', 'Havalıydı, bir süre.', 'Balonun garantisi iki metreymiş.'] },
  bowling: { label: 'Dev bovling topu', n: [2, 4, 5], c: ['Strayk! Artı bir kişi.', 'Onuncu labut oydu.', 'Yuvarlandı, yassıldı.', 'Topla arası düzelmedi, dümdüz oldu.', 'Kulvarda durmak yasaktı.', 'Ütülü görünüyor.'] },
  pres: { label: 'Kapanan duvarlar', n: [2, 5, 1], c: ['Arada kaldı.', 'Sıkıştırılmış dosya oldu.', 'Poster boyu basıldı.', 'İki taraf da haklıydı.', 'Çok bastırdılar, dayanamadı.', 'Tost istemişti, tost oldu.'] },
  hortum: { label: 'Cep hortumu', n: [2, 4, 4], c: ['Başı döndü, gerisi de.', 'Rüzgâr nereye eserse oraya gitti, parça parça.', 'Meteoroloji uyarmıştı, dinlemedi.', 'Çamaşır programı: narin değil.', 'Döndü dolaştı, dağıldı.', 'Şemsiye işe yaramazdı.'] },
  kartlar: { label: 'Kart fırtınası', n: [2, 4, 3], c: ['Kartlar fena dağıldı, o da.', 'Kâğıt kesiği, ileri seviye.', 'Desteyle arası açıldı.', 'Son kart ona saplandı.', 'Kozunu oynadılar.', 'Karıştırdılar, kestiler, dağıttılar.'] },
  sineklik: { label: 'Dev sineklik', n: [3, 4, 4], c: ['Vızıldamasaydı.', 'Şap! Masaya konmayacaktı.', 'Sinek avlayanlar bu kez onu avladı.', 'Izgara desenli oldu.', 'Yazın çok oluyor bunlardan.', 'Tek vuruşta değil, garanti olsun diye.'] },
  tahterevalli: { label: 'Ters tahterevalli', n: [4, 4, 1], c: ['Karşı taraf ağır bastı.', 'Denge meselesi.', 'Çocukken de böyle düşmüştü.', 'Bir tonluk arkadaş edinmiş.', 'İnen çıkarır, çıkan iner.', 'Fizik dersi, uygulamalı.'] },
  lazer: { label: 'Lazer ızgarası', n: [3, 5, 1], c: ['Bir şey hissetmedi, bir saniye kadar.', 'Kıpırdama demiştik.', 'Küp küp doğrandı.', 'Alarm çalışıyormuş.', 'Işık hızıyla dilimlendi.', 'Parçaları ayrı ayrı düştü.'] },
  buz: { label: 'Dondur ve kır', n: [2, 5, 2], c: ['Buz gibi oynadı, buz gibi kırıldı.', 'Soğuk davrandılar.', 'Kokteyle bir buz daha.', 'Dondu kaldı, sonra kalmadı.', 'Üşütmüş, ciddi üşütmüş.', 'Tık dedi, bin parça oldu.'] },
  bitki: { label: 'Aç saksı canavarı', n: [2, 4, 4], c: ['Bitkiyi sulamayı unutmuştu.', 'Etçil çıktı, etiketi okumamış.', 'Doğa onu geri aldı, geğirdi.', 'Vejetaryen değilmiş.', 'Yaprak dökümü.', 'Bir lokmada gitti, kemikler iade.'] },
  kaktus: { label: 'Kaktüs topçusu', n: [2, 4, 4], c: ['Sarıldılar, batıyor.', 'Dikenli tartışma.', 'Kirpi gibi oldu.', 'Kaktüsler sevgi gösterisi yaptı.', 'Her yerinden sızdırıyor.', 'Çiçek göndermişler, saksısız.'] },
  avize: { label: 'Kopan avize', n: [5, 4, 2], c: ['Aydınlandı, geç oldu.', 'Lüks bir ölüm.', 'Kristal takım tamamlandı.', 'Tavan dekorasyonu inişe geçti.', 'Işığı gördü, çok yakından.', 'Şık ama ağır.'] },
  tuvalet: { label: 'Tazyikli tuvalet', n: [4, 3, 1], c: ['Sifonu yukarı doğru çektiler.', 'Tıkanıklık açıldı.', 'Sonu tuvaletten oldu.', 'Su faturası kabarık.', 'Oturdu, kalktı, çok kalktı.', 'Tesisatçı çok geç kaldı.'] },
  arabalar: { label: 'Sinirli market arabaları', n: [2, 4, 5], c: ['İndirim izdihamı.', 'Kasada sıra vardı, sıra ondaydı.', 'Tekerlekleri hep ona çekiyordu.', 'Market arabaları birleşti.', 'Sepete eklendi.', 'Jetonunu geri alamadı.'] },
  karadelik: { label: 'Mini kara delik', n: [2, 4, 5], c: ['İçine kapandı.', 'Olay ufkunu geçti, olay oldu.', 'Makarna gibi uzadı, bitti.', 'Çekim kuvveti yüksek bir ortamdı.', 'Bir daha haber alınamadı.', 'Ayakkabısı geri geldi, kendisi gelmedi.'] },
  kukla: { label: 'Kopan kukla ipleri', n: [3, 4, 1], c: ['İpler kimdeyse hüküm onun.', 'Oynattılar, sonra dağıttılar.', 'Kuklacı çok çekti.', 'Kolu kanadı ayrı oynadı.', 'Gösteri bitti, parçalar toplansın.', 'İpini kendisi çekmedi.'] },
  pasta: { label: 'Fitilli pasta', n: [5, 3, 1], c: ['Mumu üflemeyi unuttu.', 'Pasta çok tutuldu, sonra patladı.', 'Kremalı son.', 'Doğum günü değildi, ölüm günü oldu.', 'Tatlı yedi, tatlı dağıldı.', 'Dilimlere o da dahil.'] },
  ordek: { label: 'Dev lastik ördek', n: [3, 4, 4], c: ['Vak dedi, vık dedi.', 'Ördek sevimliydi, tonajı değildi.', 'Banyo oyuncağı kontrolden çıktı.', 'Sekti, sekti, üstünde durdu.', 'Yassı kaldı, ördek gülümsüyor.', 'Küvete sığmadı, onu seçti.'] },
  cukur: { label: 'Taşınabilir çukur', n: [5, 3, 2], c: ['Önüne bakmadı, altına da.', 'Belediye çukuru kapatmamış.', 'İndi, öğütüldü, çıktı.', 'Aşağıda biri varmış.', 'Çukur onu beğenmedi, geri tükürdü.', 'Derin bir oyuncuydu.'] },
  esya: { label: 'Eşya yağmuru', n: [2, 4, 4], c: ['Yukarıdaki komşu taşınıyor.', 'Eşyalı kiralık, içinde kiracıyla.', 'Asansör yokmuş, balkondan indirdiler.', 'Beyaz eşya, kırmızı zemin.', 'Nakliyeciler sigortasızdı.', 'Ev alma, komşudan kaç.'] },
};

export const CAUSES = Object.entries(TABLE).map(([id, t]) => ({ id, label: t.label }));
const IDS = CAUSES.map((c) => c.id);

// Zincirleme kazalar. add: altyazıya eklenebilecek kısa cümleler
const CHAIN = {
  saksi: ['Üstüne de saksı.', 'Balkondan çiçek attılar.'],
  ors: ['Örs de geldi.', 'Bir de örs, garanti olsun.'],
  tava: ['Tavayla noktalandı.', 'Mutfaktan son bir selam.'],
  bomba: ['Bomba da uğradı.', 'Fitil bitti, o da.'],
  simsek: ['Hava da bozdu.', 'Gökyüzü de onayladı.'],
  oyuncak: ['Oyuncak araba ezdi geçti.', 'Kurmalı araba affetmedi.'],
  ates: ['Bir de tutuştu.', 'Hafif kızardı.'],
  kopus: ['Bir parça da kendiliğinden düştü.', 'Dikişler dayanmadı.'],
  sandalye: ['Sandalye bile kızgındı.', 'Mobilya da katıldı.'],
  tukuruk: ['Basınç yüksekti.', 'Tansiyonu son kez fırladı.'],
};
const CHAIN_IDS = Object.keys(CHAIN);
// Aynı şeyi iki kez yapmasın diye sebebe göre yasaklı zincirler
const NOCHAIN = { yildirim: ['simsek'], pasta: ['bomba'], arac: ['oyuncak'], karadelik: ['*'], bitki: ['kopus', 'tava'], meteor: ['ates'], esya: ['sandalye'], buz: ['ates'] };

const PARTS = ['head', 'upperArmL', 'upperArmR', 'foreArmL', 'foreArmR', 'handL', 'handR', 'thighL', 'thighR', 'shinL', 'shinR', 'footL', 'footR'];
const r3 = (x) => Math.round(x * 1000) / 1000;
const weighted = (rng, w) => { let t = rng.next() * w.reduce((a, b) => a + b, 0); for (let i = 0; i < w.length; i++) if ((t -= w[i]) < 0) return i; return w.length - 1; };

// Aynı elde tekrar yok. Son kullanılanlar (recent, eskiden yeniye) yalnızca başka seçenek kalmayınca, en eskisinden başlayarak döner.
export function pickCauses(rng, count, recent = []) {
  const last = new Map((recent || []).map((id, i) => [id, i]));
  const order = [...rng.shuffle(IDS.filter((id) => !last.has(id))), ...IDS.filter((id) => last.has(id)).sort((x, y) => last.get(x) - last.get(y))];
  return Array.from({ length: Math.max(0, count | 0) }, (_, i) => order[i % order.length]);
}

export function planDeath({ seed, cause } = {}) {
  const s = (Number.isFinite(seed) ? seed : 1) >>> 0;
  const rng = makeRng((s ^ 0x5bd1e995) >>> 0);
  for (let i = 0; i < 3; i++) rng.next();
  const id = TABLE[cause] ? cause : rng.pick(IDS), T = TABLE[id];
  const plan = {
    v: 1, seed: s, cause: id, label: T.label, caption: rng.pick(T.c),
    dir: r3(rng.range(0, Math.PI * 2)),       // tehdidin geldiği yön (radyan, yerel; 0 = karakterin önü)
    side: rng.chance(0.5) ? 1 : -1,
    power: r3(rng.range(0.78, 1.28)), size: r3(rng.range(0.86, 1.2)), variant: rng.int(0, 5),
    delay: r3(rng.range(0.55, 1.35)),         // sahneye girişten vuruşa kadar gerilim payı
    notice: weighted(rng, T.n),               // 0 habersiz, 1 donup kalır, 2 kaçar
    part: rng.pick(PARTS),                    // hedef uzuv
    muscle: r3(rng.range(0.6, 1.35)),         // kas gücü
    tough: r3(rng.range(0.65, 1.5)),          // eklem kopma direnci
    limbs: weighted(rng, [2, 4, 4, 3, 2]),    // en çok kaç uzuv kendiliğinden kopabilir
    bleed: r3(rng.range(1.7, 4.2)),           // ölümcül yaradan sonra kasların sönme süresi
    tail: r3(rng.range(0.5, 1.4)),
    k: Array.from({ length: 8 }, () => r3(rng.next())), // sebebe özel serbest parametreler
    chain: [],
  };
  const n = weighted(rng, [4, 5, 3]), ban = NOCHAIN[id] || [];
  if (ban[0] !== '*') {
    const pool = rng.shuffle(CHAIN_IDS.filter((c) => !ban.includes(c)));
    for (let i = 0; i < n; i++) plan.chain.push({ type: pool[i], wait: r3(rng.range(0.35, 1.1)), dir: r3(rng.range(0, Math.PI * 2)), power: r3(rng.range(0.8, 1.25)), variant: rng.int(0, 5) });
  }
  if (plan.chain.length && rng.chance(0.65)) plan.caption += ' ' + rng.pick(CHAIN[plan.chain[plan.chain.length - 1].type]);
  return plan;
}
