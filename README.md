# SON KART

Tarayıcıda oynanan, 2-6 kişilik kart oyunu. Sayfayı açan kişi **MASA AÇ** der, çıkan linki arkadaşlarına atar, herkes kendi telefonundan oynar. Hesap ve kurulum yok. Kart oyununun yanında **Balık Ruleti** modu da var: panayır makinesini kendine ya da rakibine çevir, son kalan kazanır. **Dost mu, Kazık mı?** modunda iki kişi bir sandık altının başına geçer, söz verir, sonra gizlice paylaşır ya da kapar. Hepsi tek tek ya da takımlı (2'ye 2, 3'e 3) oynanır.

- Oyun masayı açan kişinin sayfasında çalışır; o sayfa açık kaldıkça masa da açıktır.
- Diğerleri ona doğrudan (WebRTC) bağlanır. Tarayıcıları buluşturmak için PeerJS'in ücretsiz sunucusu kullanılır, oyun iletileri oradan geçmez. Doğrudan bağlantıda iki taraf birbirinin internet adresini görebilir.
- Ağ doğrudan bağlantıya izin vermezse iletiler uçtan uca şifrelenip herkese açık MQTT sunucularından (test.mosquitto.org, broker.emqx.io) geçer; sunucular içeriği göremez.
- Skorlar yalnızca masayı açan tarayıcıda saklanır.

Kullanılan kitaplıklar: three.js (MIT), Rapier (Apache-2.0), qrcode-generator (MIT). Lisanslar `lisans` klasöründe.
