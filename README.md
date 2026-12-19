# TESLİM — Monad Üzerinde Canlı Blok-Hash QR Teslimat Kanıtı

Kargo ve kapıda ödeme için **Monad Testnet (chain id 10143)** üzerinde çalışan bir teslimat kanıtı (Proof-of-Delivery) protokolü.

Alıcının ekranı her yeni Monad bloğunun hash'ini tarayıcıda üretilen geçici bir oturum anahtarıyla imzalar ve canlı bir
QR kod olarak gösterir. Kurye bu QR'ı okutur ve `confirmDelivery` işlemini zincire gönderir. Kontrat imzalanan bloğun
gerçek olduğunu (`blockhash(B) == h`), yeni olduğunu (`block.number - B <= maxBlockWindow`, varsayılan 12 blok ≈ 3.7 sn)
ve kayıtlı oturum anahtarıyla imzalandığını doğrular, ardından ödemeyi aynı işlemde kuryeye gönderir. WhatsApp'tan
iletilen bir ekran görüntüsü kullanıldığında çoktan eskimiş olur ve `ExpiredProof(blockDelta, maxWindow)` hatasıyla
**zincir üstünde reddedilir**.

Monad Blitz Kayseri v2'de (19 Aralık 2026) geliştirildi.

**Canlı demo: https://teslim-monad.vercel.app** — iki telefonda açın: biri **Alıcı · Canlı QR Ekranı**, diğeri **Kurye · Kamera QR Okuyucu** olarak.

## Yayındaki kontrat
- `TeslimProof`: [`0x6a8085e32bec718c0bc0639120d4a18aeb5addbc`](https://testnet.monadscan.com/address/0x6a8085e32bec718c0bc0639120d4a18aeb5addbc)
- Doğrulandı (Sourcify birebir eşleşme): [MonadVision](https://testnet.monadvision.com/address/0x6a8085e32bec718c0bc0639120d4a18aeb5addbc)
- Kaynak kod: [`contracts/src/TeslimProof.sol`](contracts/src/TeslimProof.sol)

## Monad Testnet ölçümleri ([spike](spike/SPIKE_RESULTS.md), [zincir üstü test](contracts/deployments/onchain-test.json))
- Blok süresi ~305 ms · `eth_sendRawTransactionSync` ile gönderimden makbuza medyan ~386 ms
- Canlı okutma: ~290–400 ms'de, 2 blok farkla onaylandı · 5 sn bekletilmiş ekran görüntüsü: `ExpiredProof(19–54, 12)`
- `blockhash()` son 256 blok için RPC hash'leriyle birebir aynı; 13/13 gerçek işlem kontrolü geçti

## Depo yapısı
| Yol | İçerik |
|---|---|
| `contracts/` | `TeslimProof.sol`, deploy / zincir üstü test / Sourcify + Etherscan doğrulama betikleri (viem + solc, Foundry yok) |
| `web/` | Next.js 16 uygulaması: 2 telefonlu canlı kamera modu (alıcı QR ekranı + kurye okuyucu), API route'ları |
| `spike/` | Gecikme ve blockhash tutarlılığı ölçüm denemesi ve ham sonuçlar |

## Yerelde çalıştırma
```bash
cp .env.example .env          # PRIVATE_KEY değerini girin (bakiyeli Monad Testnet test cüzdanı)
cd contracts && npm i
node --env-file=../.env scripts/deploy.mjs        # deployments/ ve web/src/lib/teslim-deployment.json dosyalarını yazar
node --env-file=../.env scripts/test-onchain.mjs  # süresi dolmuş kanıt revert olur, canlı kanıt ödeme yapar
node scripts/verify.mjs                           # Sourcify (MonadVision) doğrulaması
cd ../web && npm i && cp ../.env .env.local && npm run build && npm run start
```
Telefonda kamerayla okutma için HTTPS gerekir (deploy edin ya da `next dev --experimental-https` kullanın).

## Web mimarisi
- Alıcının oturum anahtarı **yalnızca tarayıcıda** üretilir ve saklanır; her bloğu imzalar (<2 ms, sıfır gas).
- Alıcı ekranı teslimat durumunu ~1.2 sn'de bir sorgular (`GET /api/delivery?id=`, sunucuda teslimat başına
  önbellekli) ve kuryenin okutması zincire işlendiği anda ödeme özetiyle birlikte yeşil onay ekranına geçer.
- `GET /api/block`: son blok sunucuda ~250 ms önbelleklenir ve asla geriye gitmez; böylece salon dolusu oy veren kişi
  blok başına tek bir RPC çağrısı üretir (herkese açık RPC ~10 istek/sn'de HTTP 429 döndürüyor).
- `POST /api/delivery`: `eth_sendRawTransactionSync` ile gerçek `createDelivery` (0.01 MON).
- `POST /api/confirm`: açık bir gas limitiyle gerçek `confirmDelivery` (Monad gas limitinin tamamını ücretlendirir).
  Süresi dolmuş kanıtlar zincir dışında **filtrelenmez**: gönderilir, zincir üstünde revert olur, çözümlenmiş hata ve
  işlem bağlantısı gösterilir.

## Dürüst kapsam
- Cüzdan sürtünmesini kaldırmak için depozitoyu sunucudaki bir test cüzdanı yatırır ve kurye işlemini o gönderir;
  bu cüzdan aynı zamanda kurye olarak kayıtlıdır (ödeme ona geri döner). Teslimat kanıtını oluşturan imza yalnızca
  tarayıcıda üretilen oturum anahtarından gelir; sunucu bu anahtarı hiç görmez.
- Sınır: TESLİM sonradan iletilen ekran görüntülerini ve kayıtları durdurur. QR'ın blok penceresi içinde kalacak
  şekilde canlı görüntülü görüşmeyle aktarılması tek başına bu mekanizmayla engellenmez (bunun için ek bir
  yakınlık sinyali gerekir).
